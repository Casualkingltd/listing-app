/** @type {import('next').NextConfig} */
const nextConfig = {
  serverExternalPackages: ["better-sqlite3"],
  experimental: {
    serverActions: { bodySizeLimit: "60mb" },
    // Every page goes through the login check (middleware), which by default keeps only the first
    // 10 MB of a request: a few phone photos are more than that, so the form arrived cut off and
    // Add product failed with "Something went wrong". Keep this at least as big as bodySizeLimit.
    middlewareClientMaxBodySize: "60mb",
  },
};
export default nextConfig;
