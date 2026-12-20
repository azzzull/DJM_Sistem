declare const __DJM_PKB_STATUS_SYNC_API_ENABLED__: boolean

/** Status PKB mengikuti data + daftar aktif/riwayat. Memerlukan migration 049; tetap false di produksi sampai 049 diterapkan dan diverifikasi. */
export const pkbStatusSyncEnabled = __DJM_PKB_STATUS_SYNC_API_ENABLED__
