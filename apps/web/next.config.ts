import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@virallens/shared'],
  experimental: {
    optimizePackageImports: ['lucide-react'],
  },
};

export default nextConfig;
