declare const __DJM_QUOTE_OWNER_REVIEW_API_ENABLED__: boolean

/** ACC Owner dan diskon penawaran. Memerlukan migration 047; harus tetap false di produksi sampai 047 diterapkan dan diverifikasi. */
export const quoteOwnerReviewEnabled = __DJM_QUOTE_OWNER_REVIEW_API_ENABLED__
