import { useCallback, useEffect, useId, useRef, useState } from "react";
import { DialogShell } from "../../shared/ui/DialogShell";
import { EmptyState, ErrorState, LoadingState } from "../../shared/ui/feedback";
import {
    Button,
    FormField,
    FormLabel,
    Input,
} from "../../shared/ui/primitives";
import { CustomerProfileCard } from "./CustomerProfileCard";
import { configurationIncludesYear, RegisteredConfigurationField } from "../vehicle-catalog/RegisteredConfigurationField";
import type { VehicleConfiguration } from "../vehicle-catalog/configurationApi";
import { VehicleCatalogPicker } from "./VehicleCatalogPicker";
import { CustomerPicker } from "./pickers";
import type { Brand, Customer } from "./selection";
import { useRead } from "./useRead";
import { useCommand } from "./useCommand";
import { canTransfer, matchLabels, OwnerName, VehicleCandidates, vehicleSummary } from "./VehicleCandidates";
import {
    candidatesAreClear,
    emptyVehicleDraft,
    identityFields,
    validateVehicleDraft,
} from "./vehicleRegistration";
import type {
    CandidatePage,
    DraftField,
    VehicleDraft,
} from "./vehicleRegistration";
import type { ContextualApi } from "./contextualApi";

const identityLabels = {
    plate: "Plat Nomer",
    chassis: "Nomor rangka / VIN",
    engine: "Nomor mesin",
};

export function VehicleForm({
    customer: boundCustomer,
    loadCatalog,
    onDismiss,
    api,
    onUseExisting,
    onRegistered,
}: {
    customer?: Customer;
    loadCatalog: (signal: AbortSignal) => Promise<readonly Brand[]>;
    onDismiss: () => void;
    api: ContextualApi;
    onUseExisting: (id: string, customerId: string) => void;
    onRegistered: (id: string, customerId: string) => void;
}) {
    const [pickedCustomer, setPickedCustomer] = useState<Customer | null>(null);
    const customer = boundCustomer ?? pickedCustomer;
    const customerId = customer?.id;
    const customerInput = useRef<HTMLInputElement>(null);
    const firstIdentity = useRef<HTMLInputElement>(null);
    const catalogRead = useRead(customerId ? loadCatalog : null);
    const [updatedCatalog, setUpdatedCatalog] = useState<
        readonly Brand[] | null
    >(null);
    const catalog =
        updatedCatalog ??
        (catalogRead.result.status === "ready" ? catalogRead.result.data : []);
    const [draft, setDraft] = useState<VehicleDraft>(emptyVehicleDraft);
    const [configuration, setConfiguration] = useState<VehicleConfiguration | null>(null);
    const [touched, setTouched] = useState<
        Partial<Record<DraftField, boolean>>
    >({});
    const [withoutPlate, setWithoutPlate] = useState(false);
    const [submitted, setSubmitted] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const [catalogPending, setCatalogPending] = useState(false);
    const [registrationError, setRegistrationError] = useState("");
    const [identityConfirmed, setIdentityConfirmed] = useState(false);
    const [candidatePage, setCandidatePage] = useState<CandidatePage | null>(
        null,
    );
    const [startTransfer, setStartTransfer] = useState(false);
    const command = useCommand();
    const request = useRef<{
        key: string;
        data: string;
        writeStarted: boolean;
    } | null>(null);
    const keepEditing = useRef<HTMLButtonElement>(null);
    const previousFocus = useRef<HTMLElement | null>(null);
    const identityHint = useId();
    const confirmationId = useId();
    const formId = useId();
    const reviewTitle = useRef<HTMLHeadingElement>(null);
    const saveButton = useRef<HTMLButtonElement>(null);
    const registrationDraft = {
        ...draft, plate: withoutPlate ? "" : draft.plate, configurationId: configuration?.id ?? null,
    };
    const validation = validateVehicleDraft(registrationDraft, catalog);
    const { plate, chassis, engine } = validation.identity;
    const findCandidates = api.findVehicleCandidates;
    const identityReady =
        Boolean(plate || chassis || engine) &&
        !identityFields.some((field) => validation.errors[field]);
    const lookup = useCallback(
        (signal: AbortSignal) =>
            findCandidates!(customerId!, { plate, chassis, engine }, signal),
        [findCandidates, customerId, plate, chassis, engine],
    );
    // Hanya pemberitahuan awal; kegagalannya diabaikan karena Simpan selalu memeriksa ulang.
    const early = useRead(
        findCandidates && customerId && identityReady ? lookup : null,
        600,
    ).result;
    const earlyMatch =
        early.status === "ready" && early.data.items.length ? early.data : null;
    const needsConfirmation = Boolean(
        validation.identity.chassis || validation.identity.engine,
    );
    const canSubmit = Boolean(
        customerId &&
        api.findVehicleCandidates &&
        api.registerVehicle &&
        catalogRead.result.status === "ready" &&
        !command.pending &&
        !catalogPending,
    );
    const dirty =
        withoutPlate || configuration !== null || Object.values(draft).some((value) => value?.trim());
    const phone = customer?.phone?.replace(/\D/g, "");

    useEffect(() => {
        if (pickedCustomer) firstIdentity.current?.focus();
    }, [pickedCustomer]);
    useEffect(() => {
        if (candidatePage && !confirming) reviewTitle.current?.focus();
    }, [candidatePage, confirming]);

    useEffect(() => {
        if (confirming) keepEditing.current?.focus();
        else if (previousFocus.current) {
            previousFocus.current.focus();
            previousFocus.current = null;
        }
    }, [confirming]);

    function allowClose() {
        if (command.pending || catalogPending) return false;
        if (!dirty) return true;
        if (!confirming)
            previousFocus.current =
                document.activeElement instanceof HTMLElement
                    ? document.activeElement
                    : null;
        setConfirming(!confirming);
        return false;
    }

    function update(field: keyof VehicleDraft, value: string) {
        setRegistrationError("");
        if (field === "chassis" || field === "engine")
            setIdentityConfirmed(false);
        if (field === "year" && configuration && !configurationIncludesYear(configuration, value)) {
            setConfiguration(null);
        }
        setDraft((previous) => ({ ...previous, [field]: value }));
    }

    function review(page: CandidatePage, transfer: boolean) {
        setStartTransfer(transfer);
        setCandidatePage(page);
    }

    function touch(field: DraftField) {
        setTouched((previous) => ({ ...previous, [field]: true }));
    }
    const plateError =
        !withoutPlate && !validation.identity.plate
            ? "Isi nomor polisi atau pilih kendaraan tanpa plat."
            : undefined;
    const fieldError = (field: DraftField) =>
        submitted || touched[field]
            ? (validation.errors[field] ??
              (field === "plate" && submitted ? plateError : undefined))
            : undefined;

    function register(dialog: HTMLDialogElement | null) {
        const send = api.registerVehicle;
        const check = api.findVehicleCandidates;
        if (!canSubmit || !send || !check || !customerId || candidatePage)
            return;
        setSubmitted(true);
        if (
            !validation.valid ||
            plateError ||
            (needsConfirmation && !identityConfirmed)
        ) {
            if (withoutPlate && validation.errors.identity)
                dialog
                    ?.querySelector<HTMLInputElement>('[name="chassis"]')
                    ?.focus();
            else if (plateError || validation.errors.identity)
                firstIdentity.current?.focus();
            else if (validation.errors.brandId)
                dialog
                    ?.querySelector<HTMLInputElement>(
                        'input[aria-required="true"]',
                    )
                    ?.focus();
            return;
        }
        const data = JSON.stringify([
            customerId,
            registrationDraft,
            identityConfirmed,
        ]);
        if (request.current?.data !== data)
            request.current = {
                key: crypto.randomUUID(),
                data,
                writeStarted: false,
            };
        const attempt = request.current;
        setRegistrationError("");
        void command.execute(
            async (signal) => {
                if (!attempt.writeStarted) {
                    const candidates = await check(
                        customerId,
                        validation.identity,
                        signal,
                    );
                    signal.throwIfAborted();
                    if (!candidatesAreClear(candidates))
                        return {
                            status: "verification_required" as const,
                            candidates,
                        };
                }
                attempt.writeStarted = true;
                const response = await send(
                    customerId,
                    registrationDraft,
                    identityConfirmed,
                    attempt.key,
                    signal,
                );
                if (
                    response.status === "registered" &&
                    response.customerId !== customerId
                )
                    throw new Error("Pelanggan respons berbeda");
                return response;
            },
            (response) => {
                if (response.status !== "registered") {
                    request.current = null;
                    review(response.candidates, false);
                    return;
                }
                dialog?.close();
                onRegistered(response.vehicleId, response.customerId);
            },
            (error: unknown) => {
                const code =
                    typeof error === "object" && error && "code" in error
                        ? error.code
                        : null;
                const status =
                    typeof error === "object" && error && "status" in error
                        ? error.status
                        : null;
                setRegistrationError(
                    status === 401
                        ? "Sesi berakhir. Masuk kembali untuk melanjutkan."
                        : code === "42501" || status === 403
                          ? "Akses registrasi ditolak. Periksa izin staf."
                          : code === "DJ076"
                            ? "Pilih konfigurasi yang sesuai dengan merek, model, dan tahun kendaraan."
                            : code === "22023"
                            ? "Registrasi ditolak. Periksa data kendaraan serta status pelanggan dan katalog."
                            : attempt.writeStarted
                              ? "Penyimpanan belum terkonfirmasi. Gunakan Simpan kendaraan untuk mencoba lagi dengan permintaan yang sama."
                              : "Pemeriksaan kendaraan gagal. Gunakan Simpan kendaraan untuk mencoba lagi.",
                );
            },
        );
    }

    return (
        <DialogShell
            open
            onDismiss={onDismiss}
            allowClose={allowClose}
            layout="sheet"
            title="Tambah Kendaraan"
            initialFocusRef={boundCustomer ? firstIdentity : customerInput}
            footer={
                !customer ? undefined : confirming ? (
                    <>
                        <Button
                            ref={keepEditing}
                            variant="ghost"
                            aria-describedby={confirmationId}
                            onClick={() => setConfirming(false)}
                        >
                            Lanjut isi
                        </Button>
                        <Button
                            onClick={(event) =>
                                event.currentTarget.closest("dialog")?.close()
                            }
                        >
                            Buang perubahan
                        </Button>
                    </>
                ) : candidatePage ? (
                    <Button
                        variant="ghost"
                        onClick={() => {
                            setCandidatePage(null);
                            requestAnimationFrame(() =>
                                saveButton.current?.focus(),
                            );
                        }}
                    >
                        Kembali ke Form
                    </Button>
                ) : (
                    <>
                        {!api.registerVehicle && (
                            <p className="subheading basis-full">
                                {api.findVehicleCandidates
                                    ? "Registrasi menunggu pemeriksaan akhir bersama penyimpanan di server."
                                    : "Pemeriksaan duplikasi dan penyimpanan belum tersedia."}
                            </p>
                        )}
                        <Button
                            ref={saveButton}
                            type="submit"
                            form={formId}
                            disabled={!canSubmit}
                        >
                            {command.pending
                                ? "Memproses…"
                                : "Simpan Kendaraan"}
                        </Button>
                    </>
                )
            }
        >
            {confirming && (
                <p id={confirmationId} className="card p-4">
                    Buang perubahan yang belum disimpan?
                </p>
            )}
            {!customer && (
                <CustomerPicker
                    searchCustomers={api.searchCustomers}
                    input={customerInput}
                    onChange={setPickedCustomer}
                />
            )}
            {customer && (
                <div hidden={confirming}>
                    {boundCustomer ? <p className="subheading dialog-description">
                        <FormLabel required>
                            Pelanggan terpilih {customer.name}
                        </FormLabel>
                        {phone ? ` · Tel. •••• ${phone.slice(-4)}` : ""}
                    </p> : <div className="mb-4">
                        <CustomerProfileCard customer={customer} getCustomer={api.getCustomer} />
                    </div>}
                    {candidatePage && (
                        <section
                            aria-labelledby={`${formId}-review`}
                            className="grid min-w-0 gap-3"
                        >
                            <h3
                                id={`${formId}-review`}
                                ref={reviewTitle}
                                tabIndex={-1}
                                className="font-bold"
                            >
                                Kandidat Kendaraan Ditemukan
                            </h3>
                            <VehicleCandidates
                                result={candidatePage}
                                enteredPlate={registrationDraft.plate}
                                customer={customer}
                                startTransfer={startTransfer}
                                onUseExisting={(id) =>
                                    onUseExisting(id, customer.id)
                                }
                            />
                        </section>
                    )}
                    <div hidden={Boolean(candidatePage)}>
                        <form
                            id={formId}
                            noValidate
                            className="grid min-w-0 gap-4"
                            aria-busy={command.pending || undefined}
                            onKeyDown={(event) => {
                                if (
                                    event.key === "Enter" &&
                                    (event.nativeEvent.isComposing ||
                                        (event.target instanceof
                                            HTMLInputElement &&
                                            event.target.getAttribute(
                                                "role",
                                            ) === "combobox"))
                                )
                                    event.preventDefault();
                            }}
                            onSubmit={(event) => {
                                event.preventDefault();
                                register(event.currentTarget.closest("dialog"));
                            }}
                        >
                            <fieldset
                                className="grid min-w-0 gap-3"
                                aria-describedby={
                                    withoutPlate ? identityHint : undefined
                                }
                            >
                                {/* <legend className="field-label">
                                    Identitas kendaraan
                                </legend> */}
                                <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                                    {identityFields.map((field) => (
                                        <FormField
                                            key={field}
                                            label={identityLabels[field]}
                                            required={
                                                field === "plate" &&
                                                !withoutPlate
                                            }
                                            error={fieldError(field)}
                                        >
                                            {(props) => (
                                                <>
                                                    <Input
                                                        {...props}
                                                        name={field}
                                                        ref={
                                                            field === "plate"
                                                                ? firstIdentity
                                                                : undefined
                                                        }
                                                        value={
                                                            registrationDraft[
                                                                field
                                                            ]
                                                        }
                                                        autoCapitalize="characters"
                                                        spellCheck={false}
                                                        required={
                                                            field === "plate" &&
                                                            !withoutPlate
                                                        }
                                                        disabled={
                                                            command.pending ||
                                                            catalogPending ||
                                                            (field ===
                                                                "plate" &&
                                                                withoutPlate)
                                                        }
                                                        maxLength={
                                                            field === "plate"
                                                                ? 24
                                                                : 64
                                                        }
                                                        onChange={(event) =>
                                                            update(
                                                                field,
                                                                event.target
                                                                    .value,
                                                            )
                                                        }
                                                        onBlur={() => {
                                                            touch(field);
                                                            const normalized =
                                                                draft[field]
                                                                    .trim()
                                                                    .replace(
                                                                        / +/g,
                                                                        " ",
                                                                    )
                                                                    .toUpperCase();
                                                            if (
                                                                normalized !==
                                                                draft[field]
                                                            )
                                                                update(
                                                                    field,
                                                                    normalized,
                                                                );
                                                        }}
                                                    />
                                                    {field === "plate" && (
                                                        <div className="flex justify-end">
                                                            <Button
                                                                variant="text"
                                                                className="text-right text-xs"
                                                                aria-expanded={
                                                                    withoutPlate
                                                                }
                                                                aria-controls={
                                                                    identityHint
                                                                }
                                                                disabled={
                                                                    command.pending
                                                                }
                                                                onClick={() => {
                                                                    setWithoutPlate(
                                                                        !withoutPlate,
                                                                    );
                                                                    setRegistrationError(
                                                                        "",
                                                                    );
                                                                }}
                                                            >
                                                                {withoutPlate
                                                                    ? "Gunakan Nomor Polisi"
                                                                    : "Kendaraan tidak memiliki plat?"}
                                                            </Button>
                                                        </div>
                                                    )}
                                                </>
                                            )}
                                        </FormField>
                                    ))}
                                </div>
                                <p
                                    id={identityHint}
                                    hidden={!withoutPlate}
                                    className={
                                        fieldError("identity")
                                            ? "field-error"
                                            : "field-hint"
                                    }
                                >
                                    Isi dan verifikasi nomor rangka (VIN) atau
                                    nomor mesin.
                                </p>
                            </fieldset>
                            <div role="status" className="min-w-0">
                                {earlyMatch && (
                                    <div className="grid min-w-0 justify-items-start gap-2 rounded-lg border border-action p-3 wrap-anywhere">
                                        <strong>Kendaraan sudah tercatat</strong>
                                        {earlyMatch.items.slice(0, 3).map((item) => (
                                            <p key={item.vehicleId}>
                                                {vehicleSummary(item)} ·{" "}
                                                {item.matchedBy
                                                    .map((field) => matchLabels[field])
                                                    .join(", ")}{" "}
                                                sama
                                                {item.ownership === "other_customer" && (
                                                    <> · Milik <OwnerName vehicleId={item.vehicleId} /></>
                                                )}
                                                {item.ownership === "unknown" &&
                                                    " · Pemilik belum tercatat"}
                                            </p>
                                        ))}
                                        <div className="flex flex-wrap gap-2">
                                            {earlyMatch.totalMatches === 1 && canTransfer(earlyMatch.items[0]) && (
                                                <Button
                                                    variant="ghost"
                                                    disabled={command.pending || catalogPending}
                                                    onClick={() => review(earlyMatch, true)}
                                                >
                                                    Pindah Tangan
                                                </Button>
                                            )}
                                            <Button
                                                variant="light"
                                                disabled={command.pending || catalogPending}
                                                onClick={() => review(earlyMatch, false)}
                                            >
                                                Lihat Riwayat &amp; Kepemilikan
                                            </Button>
                                        </div>
                                    </div>
                                )}
                            </div>
                            <div className="grid min-w-0 gap-3">
                                {needsConfirmation && (
                                    <label className="flex min-h-11 items-start gap-2">
                                        <input
                                            type="checkbox"
                                            className="mt-1 size-5 shrink-0 accent-action"
                                            checked={identityConfirmed}
                                            required
                                            disabled={command.pending}
                                            onChange={(event) =>
                                                setIdentityConfirmed(
                                                    event.target.checked,
                                                )
                                            }
                                        />
                                        <span>
                                            <FormLabel required>
                                                Saya telah mencocokkan setiap
                                                nomor rangka dan nomor mesin
                                                yang diisi dengan kendaraan atau
                                                dokumennya.
                                            </FormLabel>
                                        </span>
                                    </label>
                                )}
                                {submitted &&
                                    needsConfirmation &&
                                    !identityConfirmed && (
                                        <p className="field-error" role="alert">
                                            Konfirmasi nomor rangka atau mesin
                                            sebelum menyimpan.
                                        </p>
                                    )}
                                {catalogRead.result.status === "loading" && (
                                    <LoadingState label="Memuat katalog kendaraan…" />
                                )}
                                {catalogRead.result.status === "error" && (
                                    <ErrorState
                                        title="Katalog gagal dimuat"
                                        description={
                                            catalogRead.result.description
                                        }
                                        retryLabel="Coba lagi"
                                        onRetry={catalogRead.retry}
                                    />
                                )}
                                {catalogRead.result.status === "ready" && (
                                    <>
                                        {!catalog.length && (
                                            <EmptyState title="Katalog kendaraan belum berisi merek aktif" />
                                        )}
                                        <VehicleCatalogPicker
                                            catalog={catalog}
                                            loadCatalog={loadCatalog}
                                            value={draft}
                                            create={api.createCatalogOption}
                                            brandError={fieldError("brandId")}
                                            modelError={fieldError("modelId")}
                                            onCatalogChange={setUpdatedCatalog}
                                            onPendingChange={setCatalogPending}
                                            disabled={command.pending}
                                            onChange={(value) => {
                                                if (draft.brandId !== value.brandId || draft.modelId !== value.modelId) setConfiguration(null);
                                                setDraft((previous) => ({
                                                    ...previous,
                                                    ...value,
                                                }));
                                            }}
                                        />
                                        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                                            <FormField
                                                label="Tahun"
                                                error={fieldError("year")}
                                            >
                                                {(props) => (
                                                    <Input
                                                        {...props}
                                                        value={draft.year}
                                                        inputMode="numeric"
                                                        maxLength={4}
                                                        disabled={
                                                            command.pending
                                                        }
                                                        onChange={(event) =>
                                                            update(
                                                                "year",
                                                                event.target
                                                                    .value,
                                                            )
                                                        }
                                                        onBlur={() =>
                                                            touch("year")
                                                        }
                                                    />
                                                )}
                                            </FormField>
                                            <FormField
                                                label="Warna"
                                                error={fieldError("color")}
                                            >
                                                {(props) => (
                                                    <Input
                                                        {...props}
                                                        value={draft.color}
                                                        maxLength={60}
                                                        disabled={
                                                            command.pending
                                                        }
                                                        onChange={(event) =>
                                                            update(
                                                                "color",
                                                                event.target
                                                                    .value,
                                                            )
                                                        }
                                                        onBlur={() =>
                                                            touch("color")
                                                        }
                                                    />
                                                )}
                                            </FormField>
                                        </div>
                                        <RegisteredConfigurationField modelId={draft.modelId}
                                            year={draft.year} value={configuration} onChange={setConfiguration} disabled={command.pending} />
                                    </>
                                )}
                            </div>
                            {registrationError && (
                                <p role="alert" className="subheading">
                                    {registrationError}
                                </p>
                            )}
                        </form>
                    </div>
                </div>
            )}
        </DialogShell>
    );
}

export { VehicleForm as AddVehicleDialog };
