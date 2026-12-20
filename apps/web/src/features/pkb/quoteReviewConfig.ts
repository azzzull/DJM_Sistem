declare const __DJM_QUOTE_OWNER_REVIEW_API_ENABLED__: boolean

/** ACC Owner dan diskon penawaran. Memerlukan migration 047; harus tetap false di produksi sampai 047 diterapkan dan diverifikasi. */
export const quoteOwnerReviewEnabled = __DJM_QUOTE_OWNER_REVIEW_API_ENABLED__

declare const __DJM_PKB_FINAL_BILL_API_ENABLED__: boolean

/** Diskon per item, "lain kali", dan tagihan aktual. Memerlukan migration 048 di atas 047; false di produksi sampai terverifikasi. */
export const finalBillEnabled = __DJM_PKB_FINAL_BILL_API_ENABLED__
