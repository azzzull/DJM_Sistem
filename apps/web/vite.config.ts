import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { readSupabaseConfig } from "./src/features/auth/config";
import { resolveFlags, target } from "./release/target";

export default defineConfig(({ command, mode }) => {
    const env = loadEnv(mode, process.cwd(), ["VITE_SUPABASE_", "VITE_DJM_"]);
    const supabase = readSupabaseConfig(env);
    const production = URL.parse(env.VITE_SUPABASE_URL ?? "")?.origin === target.supabase;
    if ((mode === "release" && !production) || (production && !supabase)) {
        throw new Error("Konfigurasi rilis DJM harus memakai origin produksi dan publishable key atau legacy anon key.");
    }
    const workersBuild = command === "build" && process.env.WORKERS_CI === "1";
    const { flags, define } = resolveFlags(env, production, workersBuild);
    const release = { id: randomUUID(), environment: production ? "production" : "development", flags };

    return {
        // Inject only validated public configuration rather than serializing the raw VITE_ environment.
        envPrefix: [],
        define: {
            __DJM_SUPABASE_CONFIG__: JSON.stringify(supabase),
            __DJM_BUILD_ID__: JSON.stringify(release.id),
            ...define,
        },
        build: {
            rollupOptions: {
                input:
                    mode === "e2e"
                        ? {
                              app: resolve("index.html"),
                              pkbFixture: resolve("tests/fixtures/pkb.html"),
                          }
                        : undefined,
                output: supabase
                    ? {
                          manualChunks(id) {
                              if (id.includes("/node_modules/@supabase/"))
                                  return "supabase";
                          },
                      }
                    : undefined,
            },
        },
        plugins: [
            react(),
            tailwindcss(),
            {
                name: "djm-release-manifest",
                generateBundle() {
                    this.emitFile({ type: "asset", fileName: "release.json", source: JSON.stringify(release) });
                },
            },
            VitePWA({
                strategies: "injectManifest",
                srcDir: "src/app",
                filename: "sw.ts",
                injectRegister: false,
                manifest: {
                    id: "/",
                    name: "Diant Jaya Motor",
                    short_name: "DJM",
                    lang: "id",
                    description: "Sistem Management Bengkel Diant Jaya Motor.",
                    start_url: "/",
                    scope: "/",
                    display: "standalone",
                    theme_color: "#ED1B24",
                    background_color: "#F6F7F9",
                    icons: [
                        {
                            src: "djm-192.png",
                            sizes: "192x192",
                            type: "image/png",
                            purpose: "any",
                        },
                        {
                            src: "djm-512.png",
                            sizes: "512x512",
                            type: "image/png",
                            purpose: "any",
                        },
                    ],
                },
                injectManifest: { globPatterns: ["**/*.{html,js,css,png,jpg}", "release.json"] },
            }),
        ],
    };
});
