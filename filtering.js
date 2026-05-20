import fs from 'fs';
import { ParquetReader } from '@dsnp/parquetjs';
import puppeteer from 'puppeteer-extra';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';

puppeteer.use(StealthPlugin());

async function isShopifyWithStealth(url) {
    const formatedUrl = url.startsWith('http') ? url : `https://${url}`;
    
    const browser = await puppeteer.launch({ 
        headless: true,
        ignoreHTTPSErrors: true, 
        args: [
            '--no-sandbox', 
            '--disable-setuid-sandbox',
            '--disable-http2',
            '--disable-blink-features=AutomationControlled'
        ]
    });
    
    const page = await browser.newPage();

    try {
        await page.setRequestInterception(true);
        page.on('request', (req) => {
            const tip = req.resourceType();
            if (tip === 'image' || tip === 'stylesheet' || tip === 'font' || tip === 'media') {
                req.abort();
            } else {
                req.continue();
            }
        });

         const response = await page.goto(formatedUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
        
        const headers = response.headers();
        if (headers['server']?.toLowerCase().includes('shopify')) {
            await browser.close();
            return true;
        }

        const html = await page.content();
        const detected = html.includes('cdn.shopify.com') || 
                         html.includes('shopify-cloud') || 
                         html.includes('gid://shopify/') || 
                         html.includes('.myshopify.com');

        await browser.close();
        return detected;

    } catch (err) {
        await browser.close();
        return false;
    }
}


export async function filterParquet(pathToParquet) {
    console.log(` Opening snappy.parquet file: ${pathToParquet}`);
    const listUrls = [];

    try {
        const reader = await ParquetReader.openFile(pathToParquet);
        const cursor = reader.getCursor();
        let row = null;

        while (row = await cursor.next()) {
            const urlRaw = row.root_domain
            if (urlRaw) {

                const urlString = String(urlRaw).trim();
                listUrls.push(urlString);
            }
        }
        await reader.close();

        if (listUrls.length === 0) {
            console.error(`File was read, but 0 URLs got found.`);
            return;
        }

        console.log(`Extracted ${listUrls.length} URLs. Start filtering...`);

    } catch (error) {
        console.error(`Could not read the snappy.parquet file`, error.message);
        return;
    }

    const filteredShopify = [];
    const BATCH_SIZE = 5; 

    for (let i = 0; i < listUrls.length; i += BATCH_SIZE) {
        const batch = listUrls.slice(i, i + BATCH_SIZE);
        console.log(`Processing batch ${Math.floor(i / BATCH_SIZE) + 1} of ${Math.ceil(listUrls.length / BATCH_SIZE)}...`);
        
        await Promise.all(batch.map(async (url) => {
            if (await isShopifyWithStealth(url)) {
                console.log(`[DETECTAT]: ${url}`);
                filteredShopify.push(url.startsWith('http') ? url : `https://${url}`);
            }
        }));
    }

    fs.writeFileSync('./filtered.json', JSON.stringify(filteredShopify, null, 2));
    console.log(`\n Prefiltering is done! Saving ${filteredShopify.length} websites in filtered.json`);
}