import puppeteer from 'puppeteer';
import { URL } from 'url';
import {filterParquet} from './filtering.js';
import fs from 'fs';

async function scanAllShopifyTechnologies(url) {

    const formatUrl = url.trim().startsWith('http') ? url.trim() : `https://${url.trim()}`;

    const browser = await puppeteer.launch({ 
        headless: true,
        ignoreHTTPSErrors: true,
        args: [
            '--disable-http2',
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-blink-features=AutomationControlled'
        ]
    });

    const page = await browser.newPage();
    page.setDefaultNavigationTimeout(30000);
    page.setDefaultTimeout(30000);

    const scanResult = {
        target_url: formatUrl,
        scanned_at: new Date().toISOString(),
        is_shopify_store: false,
        is_headless: false,
        headless_details: [],
        detected_technologies: {
            shopify_modern_extensions: [],
            shopify_legacy_apps: [],
            native_shopify_pixels: [],
            external_third_party_services: []
        }
    };

    const targetDomain = new URL(formatUrl).hostname.replace('www.', '');
    const allNetworkUrls = [];

    page.on('request', request => {
        allNetworkUrls.push(request.url());
    });

    page.on('response', async (response) => {
        const contentType = response.headers()['content-type'] || '';
        if (contentType.includes('application/json') || contentType.includes('text/plain')) {
            try {
                const body = await response.text();
                if (body.includes('gid://shopify/') && !scanResult.is_headless) {
                    scanResult.is_headless = true;
                    scanResult.headless_details.push("Detected GraphQL ID 'gid://shopify/' hidden in JSON responses.");
                }
            } catch (e) {}
        }
    });

    try {
        const response = await page.goto(formatUrl, { waitUntil: 'domcontentloaded', timeout: 40000 });
        
        await new Promise(resolve => setTimeout(resolve, 3000));
        
        const headers = response ? response.headers() : {};
        const htmlContent = await page.content();

        const hasShopifySign = headers['server']?.toLowerCase().includes('shopify') || 
                               htmlContent.includes('cdn.shopify.com') || 
                               htmlContent.includes('shopify-cloud');

        if (!hasShopifySign && !scanResult.is_headless) {
            await browser.close();
            return { url, is_shopify_store: false, message: "This website does not use Shopify." };
        }
        
        scanResult.is_shopify_store = true;

        const uniqueExtensions = new Set();
        const uniqueLegacyApps = new Set();
        const uniqueExternalDomains = new Set();

        allNetworkUrls.forEach(reqUrl => {
            if (reqUrl.includes('cdn.shopify.com/extensions/')) {
                try {
                    const part = reqUrl.split('cdn.shopify.com/extensions/')[1];
                    const folder = part.split('/')[1];
                    const parts = folder.split('-');
                    if (parts.length > 1 && !isNaN(parts[parts.length - 1])) {
                        parts.pop();
                    }
                    uniqueExtensions.add(parts.join('-'));
                } catch (e) {}
            }
            else if (reqUrl.includes('apps.shopifycdn.com/storefront/scripts/')) {
                try {
                    const part = reqUrl.split('apps.shopifycdn.com/storefront/scripts/')[1];
                    const appName = part.split('.js')[0];
                    uniqueLegacyApps.add(appName);
                } catch (e) {}
            }
            else {
                try {
                    const parsedUrl = new URL(reqUrl);
                    const host = parsedUrl.hostname.replace('www.', '');
                    
                    if (!host.includes(targetDomain) && 
                        !host.includes('shopify.com') && 
                        !host.includes('shopify-cloud.com') &&
                        !host.includes('shopifycdn.com')) {
                        
                        const domainParts = host.split('.');
                        if (domainParts.length >= 2) {
                            const baseDomain = domainParts.slice(-2).join('.');
                            uniqueExternalDomains.add(baseDomain);
                        }
                    }
                } catch (e) {
                    console.error(`[TIMEOUT/EROARE LOGATA] Am sarit peste ${url}. Motiv: ${error.message}`);
                }
            }
        });

        scanResult.detected_technologies.shopify_modern_extensions = Array.from(uniqueExtensions);
        scanResult.detected_technologies.shopify_legacy_apps = Array.from(uniqueLegacyApps);
        scanResult.detected_technologies.external_third_party_services = Array.from(uniqueExternalDomains);

        const pixelData = await page.evaluate(() => {
            const pixels = [];
            if (typeof window.ShopifyAnalytics?.lib?.config?.Trekkie === 'object') {
                const config = window.ShopifyAnalytics.lib.config.Trekkie;
                if (config.is_facebook_pixel_enabled) pixels.push("Meta (Facebook) Pixel PRESENT");
                if (config.is_google_analytics_enabled || config.is_google_tag_manager_enabled) pixels.push("Google Analytics / GTM PRESENT");
                if (config.is_tiktok_pixel_enabled) pixels.push("TikTok Pixel PRESENT");
                if (config.is_pinterest_pixel_enabled) pixels.push("Pinterest Pixel PRESENT");
                if (config.is_snap_pixel_enabled) pixels.push("Snapchat Pixel PRESENT");
            }
            
            return {
                pixels,
                has_next: typeof window.__NEXT_DATA__ !== 'undefined',
                has_nuxt: typeof window.__NUXT__ !== 'undefined',
                has_shopify_window: typeof window.isShopify !== 'undefined'
            };
        });

        scanResult.native_shopify_pixels = pixelData.pixels;

    } catch (error) {
        console.error(`Error while scanning ${url}:`, error.message);
    }

    await browser.close();
    return scanResult;
}

export async function ScannAll() {
    const caleFiltered = './filtered.json';
    const caleResults = './results.json';

    const toateFisierele = fs.readdirSync('./');
    const fisierParquetGasit = toateFisierele.find(fisier => fisier.endsWith('.snappy.parquet'));

    if (!fisierParquetGasit) {
        console.error(`[ERROR] Nu am gasit niciun fisier .snappy.parquet in folderul proiectului!`);
        console.error(`Te rog adauga un fisier valid (ex: date.snappy.parquet) si incearca din nou.`);
        return;
    }

    console.log(`[AUTODETECT]Found this file: ${fisierParquetGasit}`);

    await filterParquet(`./${fisierParquetGasit}`);

    if (!fs.existsSync(caleFiltered)) {
        console.error(`[ERROR] Could not find the file ${caleFiltered}.`);
        return;
    }

    const siteuriDeScanat = JSON.parse(fs.readFileSync(caleFiltered, 'utf8'));
    console.log(`[START SCANNING ALL] Loaded ${siteuriDeScanat.length} websites from ${caleFiltered}.`);

    const rezultateFinale = [];
    const BATCH_SIZE = 3;

    for (let i = 0; i < siteuriDeScanat.length; i += BATCH_SIZE) {
        const lotCurent = siteuriDeScanat.slice(i, i + BATCH_SIZE);
        console.log(`\n[PROGRESS] Processing: ${i} -> ${Math.min(i + BATCH_SIZE, siteuriDeScanat.length)} / ${siteuriDeScanat.length}`);

        await Promise.all(lotCurent.map(async (url) => {
            console.log(`[SCANNING]: ${url}`);
            const rezultatSite = await scanAllShopifyTechnologies(url);
            rezultateFinale.push(rezultatSite);
            console.log(`[DONE]: ${url}`);
        }));

        
        fs.writeFileSync(caleResults, JSON.stringify(rezultateFinale, null, 2));
    }

    console.log(`\n[SUCCES] Deep Scan complete! All result are stored in '${caleResults}'`);
}

await ScannAll();