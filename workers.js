/**
 * Welcome to Cloudflare Workers! This is your first worker.
 *
 * - Run "npm run dev" in your terminal to start a development server
 * - Open a browser tab at http://localhost:8787/ to see your worker in action
 * - Run "npm run deploy" to publish your worker
 *
 * Learn more at https://developers.cloudflare.com/workers/
 */

// enclosed.cc 转发代理：只放行白名单来源，只转发 notes 接口
const UPSTREAM = 'https://enclosed.cc'

// 允许的来源（Origin 头不带路径和结尾斜杠）
const ALLOWED_ORIGINS = [
    'https://chat-unrestricted.fur0.com', // 网页端
'http://127.0.0.1:18765',             // APK 内置本地服务器（WebView 的真实 Origin）
// 'http://localhost:8090',           // 需要本地 pnpm dev 调试时再打开
]

export default {
    async fetch(request) {
        const origin = request.headers.get('Origin') ?? ''

        // 不在白名单：直接 403，且不返回任何 CORS 头（浏览器会拦掉）
        if (!ALLOWED_ORIGINS.includes(origin)) {
            return new Response('Forbidden,Please use: https://github.com/xiaohuangbo/chat-demo-unrestricted', { status: 403 })
        }

        const cors = {
            'Access-Control-Allow-Origin': origin,
            'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type',
            'Access-Control-Max-Age': '86400',
            Vary: 'Origin',
        }

        // 预检
        if (request.method === 'OPTIONS') {
            return new Response(null, { status: 204, headers: cors })
        }

        // 只允许 /api/notes 与 /api/notes/<id>，避免被当成开放代理
        const url = new URL(request.url)
        if (!/^\/api\/notes(\/[A-Za-z0-9_-]{1,64})?$/.test(url.pathname)) {
            return new Response('Not found', { status: 404, headers: cors })
        }
        if (request.method !== 'GET' && request.method !== 'POST') {
            return new Response('Method not allowed', { status: 405, headers: cors })
        }

        // 转发到 enclosed.cc
        const upstream = await fetch(`${UPSTREAM}${url.pathname}`, {
            method: request.method,
            headers: { 'Content-Type': 'application/json' },
            body: request.method === 'POST' ? request.body : undefined,
        })

        // 原样带回状态码和响应体，只补 CORS 头
        const headers = new Headers(upstream.headers)
        for (const [key, value] of Object.entries(cors)) headers.set(key, value)
            headers.delete('Content-Encoding') // 避免与 Cloudflare 的压缩重复

            return new Response(upstream.body, { status: upstream.status, headers })
    },
}
