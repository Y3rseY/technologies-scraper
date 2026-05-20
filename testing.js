async function isShopify(url) {
    const formatUrl = url.startsWith('http') ? url : `https://${url}`;
    try {
        const res = await fetch(formatUrl, { signal: AbortSignal.timeout(5000) });
        const server = res.headers.get('server') || '';
        if (server.toLowerCase().includes('shopify')) return true;

        const html = await res.text();
        return html.includes('cdn.shopify.com') || 
               html.includes('shopify-cloud') || 
               html.includes('gid://shopify/') || 
               html.includes('.myshopify.com');
    } catch {
        return false;
    }
}