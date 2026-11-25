export const custodyItems = {
    stnk: "STNK",
    jack: "Dongkrak",
    spare_tire: "Ban serep",
    toolkit: "Toolkit / kunci-kunci",
    audio: "Audio / head unit",
    dashcam: "Dashcam",
    mats: "Karpet / alas",
    accessories: "Aksesoris tambahan",
    etoll: "E-Toll / E-Money",
} as const;

export type CustodyItem = keyof typeof custodyItems;
export const custodyItemKeys = Object.keys(custodyItems) as CustodyItem[];

export type OvernightCustodyDetails = {
    items: CustodyItem[];
    otherItems: string | null;
    conditionNote: string | null;
};
import {
    dateTimeInZone,
    formatDateTime,
    parseLocalDateTime,
    workshopTimeZone,
} from "../../shared/ui/dateTime";

export function custodyDate(
    form: FormData,
    name: string,
    previous: string | null = null,
) {
    const value = String(form.get(name) ?? "");
    if (!value) return null;
    if (
        previous &&
        formatDateTime(dateTimeInZone(workshopTimeZone, new Date(previous))) ===
            value
    )
        return previous;
    return (
        parseLocalDateTime(value, workshopTimeZone)?.toISOString() ?? undefined
    );
}
