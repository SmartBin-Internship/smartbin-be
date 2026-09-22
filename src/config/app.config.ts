export const appConfig = () => ({
  port: parseInt(process.env.PORT || '3000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  publicUrl:
    process.env.APP_PUBLIC_URL ||
    `http://localhost:${process.env.PORT || 3000}`,
});
