const nextConfig = {
  devIndicators: false,
  serverExternalPackages: ['alipay-sdk', 'creem', 'typescript'],
  poweredByHeader: false,
  outputFileTracingExcludes: { '/*': ['./.data/**/*', './.env*', './build/**/*', './**/*.pem'] },
  experimental: { cpus: 2 },
};
export default nextConfig;
