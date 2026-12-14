import './index.css'

/** Routes served by the app bundle. Everything else is the public site (landing, legal pages, 404). */
const APP = ['/login', '/register', '/accept-invite', '/dashboard', '/invoices', '/team', '/approvals', '/vendors', '/notifications', '/settings', '/reports', '/audit']
const { pathname } = location
const inApp = APP.some((p) => pathname === p || pathname.startsWith(`${p}/`))
const root = document.getElementById('root')!

// Two bundles so a visitor reading the landing page never downloads the app (router, query, axios, forms).
void (inApp ? import('./app/boot') : import('./site/boot')).then((m) => m.boot(root))
