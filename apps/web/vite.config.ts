import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import { readSupabaseConfig } from "./src/features/auth/config";

export default defineConfig(({ mode }) => {
    const supabase = readSupabaseConfig(
        loadEnv(mode, process.cwd(), "VITE_SUPABASE_"),
    );
    const customerEnv = loadEnv(mode, process.cwd(), "VITE_DJM_CUSTOMER_");
    const catalogEnv = loadEnv(
        mode,
        process.cwd(),
        "VITE_DJM_VEHICLE_CATALOG_API",
    );
    const vehicleEnv = loadEnv(
        mode,
        process.cwd(),
        "VITE_DJM_VEHICLE_REGISTRY_API",
    );
    const managementEnv = loadEnv(
        mode,
        process.cwd(),
        "VITE_DJM_VEHICLE_MANAGEMENT_API",
    );
    const mechanicEnv = loadEnv(mode, process.cwd(), "VITE_DJM_MECHANIC_");
    const pkbEnv = loadEnv(mode, process.cwd(), "VITE_DJM_PKB_API");
    const jobsEnv = loadEnv(mode, process.cwd(), "VITE_DJM_SERVICE_JOBS_API");
    const overnightEnv = loadEnv(mode, process.cwd(), "VITE_DJM_VEHICLE_OVERNIGHT_API");
    const custodyEnv = loadEnv(mode, process.cwd(), "VITE_DJM_VEHICLE_CUSTODY_FLOW");
    const recordEnv = loadEnv(mode, process.cwd(), "VITE_DJM_WORKSHOP_RECORD_API");
    const dashboardEnv = loadEnv(mode, process.cwd(), "VITE_DJM_DASHBOARD_");
    const customerApi = customerEnv.VITE_DJM_CUSTOMER_API === "true";
    const customerList =
        customerApi && customerEnv.VITE_DJM_CUSTOMER_LIST_API === "true";

    return {
        // Inject only validated public configuration rather than serializing the raw VITE_ environment.
        envPrefix: [],
        define: {
            __DJM_SUPABASE_CONFIG__: JSON.stringify(supabase),
            __DJM_CUSTOMER_API_ENABLED__: JSON.stringify(customerApi),
            __DJM_CUSTOMER_LIST_ENABLED__: JSON.stringify(customerList),
            __DJM_VEHICLE_CATALOG_API_ENABLED__: JSON.stringify(
                catalogEnv.VITE_DJM_VEHICLE_CATALOG_API === "true",
            ),
            __DJM_VEHICLE_REGISTRY_API_ENABLED__: JSON.stringify(
                vehicleEnv.VITE_DJM_VEHICLE_REGISTRY_API === "true",
            ),
            __DJM_VEHICLE_MANAGEMENT_API_ENABLED__: JSON.stringify(
                managementEnv.VITE_DJM_VEHICLE_MANAGEMENT_API === "true",
            ),
            __DJM_MECHANIC_API_ENABLED__: JSON.stringify(
                mechanicEnv.VITE_DJM_MECHANIC_API === "true",
            ),
            __DJM_MECHANIC_REACTIVATION_API_ENABLED__: JSON.stringify(
                mechanicEnv.VITE_DJM_MECHANIC_REACTIVATION_API === "true",
            ),
            __DJM_PKB_API_ENABLED__: JSON.stringify(pkbEnv.VITE_DJM_PKB_API === "true"),
            __DJM_SERVICE_JOBS_API_ENABLED__: JSON.stringify(
                jobsEnv.VITE_DJM_SERVICE_JOBS_API === "true",
            ),
            __DJM_VEHICLE_OVERNIGHT_API_ENABLED__: JSON.stringify(
                overnightEnv.VITE_DJM_VEHICLE_OVERNIGHT_API === "true",
            ),
            __DJM_VEHICLE_CUSTODY_FLOW_ENABLED__: JSON.stringify(
                custodyEnv.VITE_DJM_VEHICLE_CUSTODY_FLOW === "true",
            ),
            __DJM_WORKSHOP_RECORD_API_ENABLED__: JSON.stringify(
                recordEnv.VITE_DJM_WORKSHOP_RECORD_API === "true",
            ),
            __DJM_DASHBOARD_KPI_API_ENABLED__: JSON.stringify(
                dashboardEnv.VITE_DJM_DASHBOARD_KPI_API === "true",
            ),
            __DJM_DASHBOARD_RECENT_PKB_API_ENABLED__: JSON.stringify(
                dashboardEnv.VITE_DJM_DASHBOARD_RECENT_PKB_API === "true",
            ),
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
            VitePWA({
                registerType: "autoUpdate",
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
                workbox: {
                    globPatterns: ["**/*.{html,js,css,png,jpg}"],
                    navigateFallbackDenylist: [
                        /^\/api(?:\/|$)/,
                        /^\/servis(?:[/?]|$)/,
                    ],
                    runtimeCaching: [
                        {
                            // Resolve the current release for a new Servis navigation.
                            urlPattern: ({ request, sameOrigin, url }) =>
                                request.mode === "navigate" &&
                                sameOrigin &&
                                /^\/servis(?:\/|$)/.test(url.pathname),
                            handler: "NetworkOnly",
                            options: {
                                precacheFallback: { fallbackURL: "/index.html" },
                            },
                        },
                    ],
                },
            }),
        ],
    };
});
