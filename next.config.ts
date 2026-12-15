import type { NextConfig } from 'next';

// Cache Components / partial prefetching are OFF on purpose: this is a fully logged-in, per-user ERP where every page
// reads the session and the database at request time, so ordinary dynamic rendering is the right model.
const nextConfig: NextConfig = {
  // + the CRM/ERP API (server/src, run inside /api/crm and /api/erp): Node packages loaded at run time, not bundled
  serverExternalPackages: ['exceljs', 'mariadb', '@prisma/adapter-mariadb', 'argon2', 'express', 'multer', 'socket.io', 'imapflow', 'mailparser', 'mammoth', 'unpdf', 'file-type', '@vercel/blob'],
  // CRM and ERP websites (public/crm, public/erp — scripts/build-websites.mjs) are single-page apps: any path that is not a
  // real file (e.g. /crm/leads/12) loads the site's index.html, and the site's router shows the right screen.
  async rewrites() {
    return {
      beforeFiles: [],
      afterFiles: [],
      fallback: [
        { source: '/crm/:path*', destination: '/crm/index.html' },
        { source: '/erp/:path*', destination: '/erp/index.html' },
      ],
    };
  },
  // the static (no-server) apps live in public/offline; give their folders clean addresses
  // (redirects, not rewrites: the apps use relative script paths, so the address must end in index.html)
  async redirects() {
    // Vercel previews are the client demo: the site's own address and /login open the common sign-in page with the
    // Marketing CRM / Recruitment ERP switch (the query string, e.g. ?_vercel_share=…, is kept). Production is unchanged.
    const previewDemo = process.env.VERCEL_ENV === 'preview'
      ? [{ source: '/', destination: '/crm/login', permanent: false }, { source: '/login', destination: '/crm/login', permanent: false }]
      : [];
    return [
      ...previewDemo,
      { source: '/offline/final', destination: '/offline/final/index.html', permanent: false },
      { source: '/offline/final/', destination: '/offline/final/index.html', permanent: false },
      { source: '/offline/template', destination: '/offline/template/index.html', permanent: false },
      { source: '/offline/template/', destination: '/offline/template/index.html', permanent: false },
    ];
  },
};

export default nextConfig;
