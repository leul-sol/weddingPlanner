/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@wedlink/shared'],
  async rewrites() {
    // Proxy API calls to the NestJS backend so cookies share the origin in dev.
    // 127.0.0.1, not "localhost": the API listens on IPv4 loopback only.
    const api = process.env.API_PROXY_URL ?? 'http://127.0.0.1:4100';
    return [{ source: '/api/:path*', destination: `${api}/api/:path*` }];
  },
};

export default nextConfig;
