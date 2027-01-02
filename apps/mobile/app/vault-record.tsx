import "@formatjs/intl-displaynames/polyfill.js";
import "@formatjs/intl-displaynames/locale-data/en.js";
import "@formatjs/intl-displaynames/locale-data/fr.js";
import "@formatjs/intl-displaynames/locale-data/ru.js";
import "@formatjs/intl-displaynames/locale-data/zh.js";
import type { VaultRecordDetail, VaultRecordKind } from "@tangow/contracts";
import { vaultRecordLimits } from "@tangow/contracts";
import {
  maskedVaultCard,
  vaultBotLabel,
  vaultCountries,
  vaultCountryName,
  vaultExpiryIssue,
  vaultRecordDraft,
  vaultRecordInput,
  vaultRecordReady,
  vaultSecurityCodeInvalid,
} from "@tangow/core";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet } from "react-native";
import {
  Group,
  GroupAction,
  LoadFailed,
  LoadingRows,
  Row,
  useFocusedRead,
} from "../components/bot-page/kit";
import { SpokenError } from "../components/bot-page/spoken-error";
import { NativeMenu } from "../components/native-menu";
import { NativeSymbol } from "../components/native-symbol";
import { PreviewSheet } from "../components/preview-sheet";
import { VaultBotPicker } from "../components/vault-bot-picker";
import { VaultField } from "../components/vault-field";
import { rpc } from "../lib/api";
import { mobileTokens } from "../lib/appearance";
import { useI18n } from "../lib/i18n";
import { useThemedStyles } from "../lib/native";
import { readVaultBots, readVaultContacts } from "../lib/vault";

export default function VaultRecord() {
  const { id, kind } = useLocalSearchParams<{ id?: string; kind?: VaultRecordKind }>();
  if (id) return <SavedRecord key={id} id={id} />;
  return kind === "card" || kind === "contact" ? <RecordScreen kind={kind} /> : null;
}

function SavedRecord({ id }: { id: string }) {
  const styles = useThemedStyles(createStyles);
  const { read, retry } = useFocusedRead(
    () => rpc<VaultRecordDetail>("vaultRecords/get", { id }),
    [id],
  );
  if (read.kind === "ready") return <RecordScreen kind={read.value.kind} item={read.value} />;
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      {read.kind === "failed" ? <LoadFailed onRetry={retry} /> : <LoadingRows />}
    </ScrollView>
  );
}

function RecordScreen({ kind, item }: { kind: VaultRecordKind; item?: VaultRecordDetail }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const styles = useThemedStyles(createStyles);
  const [editing, setEditing] = useState(!item);
  const [draft, setDraft] = useState(() => vaultRecordDraft(kind, item));
  const [submitted, setSubmitted] = useState(false);
  const [showCode, setShowCode] = useState(false);
  const botRead = useFocusedRead(readVaultBots, []);
  const contactsRead = useFocusedRead(
    () => (kind === "card" ? readVaultContacts() : Promise.resolve([])),
    [kind],
  );
  const bots = botRead.read.kind === "ready" ? botRead.read.value : null;
  const contacts = contactsRead.read.kind === "ready" ? contactsRead.read.value : [];
  const billingContactId = draft.kind === "card" ? draft.billingContactId : null;
  const billingLabel = contacts.find(({ id }) => id === billingContactId)?.label;
  const selection = editing ? draft.bots : (item?.bots ?? []);
  const botsLabel = vaultBotLabel(selection, bots, {
    all: t("All bots"),
    none: t("No bots"),
    selected: t("Selected bots"),
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const title = item
    ? item.label || t("Card")
    : kind === "card"
      ? t("New card")
      : t("New contact details");
  const ready = vaultRecordReady(draft, Boolean(item));
  const expiryIssue =
    draft.kind === "card" &&
    vaultExpiryIssue(draft.expiry, item?.kind === "card" ? item.expiry : undefined);

  const codeInvalid =
    draft.kind === "card" &&
    vaultSecurityCodeInvalid(draft.securityCode, !item || Boolean(draft.number.trim()));

  async function save() {
    if (!ready || busy) return;
    setSubmitted(true);
    if (expiryIssue || codeInvalid) return;
    setBusy(true);
    setError("");
    try {
      const input = vaultRecordInput(draft);
      if (item) await rpc("vaultRecords/update", { ...input, id: item.id });
      else await rpc("vaultRecords/create", input);
      router.back();
    } catch {
      setError(t("Check the fields and try again."));
      setBusy(false);
    }
  }

  function cancelEdit() {
    if (!item) {
      router.back();
      return;
    }
    setDraft(vaultRecordDraft(kind, item));
    setSubmitted(false);
    setShowCode(false);
    setError("");
    setEditing(false);
  }

  function remove() {
    if (!item || busy) return;
    const name = item.kind === "card" ? `${title} ${maskedVaultCard(item.last4)}` : title;
    Alert.alert(t("Remove {name}?", { name }), undefined, [
      { text: t("Cancel"), style: "cancel" },
      {
        text: t("Remove"),
        style: "destructive",
        onPress: async () => {
          setBusy(true);
          setError("");
          try {
            await rpc("vaultRecords/remove", { id: item.id });
            router.back();
          } catch {
            setError(t("Could not remove"));
            setBusy(false);
          }
        },
      },
    ]);
  }

  const left = {
    label: editing ? t("Cancel") : t("Edit"),
    disabled: busy,
    onPress: editing
      ? cancelEdit
      : () => {
          setError("");
          setEditing(true);
        },
  };
  const right = {
    label: editing ? t("Save") : t("Done"),
    disabled: busy || (editing && !ready),
    onPress: editing ? save : () => router.back(),
  };

  return (
    <>
      <Stack.Screen
        options={{
          title,
          headerBackVisible: false,
          headerLeft: () => <GroupAction {...left} />,
          headerRight: () => <GroupAction {...right} emphasized />,
          unstable_headerLeftItems: () => [{ type: "button", ...left }],
          unstable_headerRightItems: () => [{ type: "button", variant: "done", ...right }],
        }}
      />
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        {!editing && item ? (
          <>
            <Group>
              {item.kind === "card" ? (
                <>
                  <Row label={t("Card number")} subline={maskedVaultCard(item.last4)} />
                  {item.holder ? <Row label={t("Name on card")} subline={item.holder} /> : null}
                  <Row label={t("Expires")} subline={item.expiry} />
                  {item.nickname ? <Row label={t("Nickname")} subline={item.nickname} /> : null}
                  {billingLabel ? (
                    <Row label={t("Billing address")} subline={billingLabel} />
                  ) : null}
                </>
              ) : (
                <>
                  <Row label={t("Full name")} subline={item.fullName} />
                  {[
                    [t("Address"), item.address],
                    [t("Address line 2"), item.addressLine2],
                    [t("City"), item.city],
                    [t("State or region"), item.region],
                    [t("Country"), vaultCountryName(item.country, locale)],
                    [t("Postal code"), item.postalCode],
                    [t("Phone"), item.phones?.join("\n")],
                    [t("Email"), item.emails?.join("\n")],
                    [t("Label"), item.contactLabel],
                  ].map(([label, value]) =>
                    label && value ? (
                      <Row key={label} label={label} subline={value} sublineLines={0} />
                    ) : null,
                  )}
                </>
              )}
              {item.instructions ? (
                <Row label={t("Instructions")} subline={item.instructions} sublineLines={0} />
              ) : null}
              <Row label={t("Bots")} subline={botsLabel} />
            </Group>
            <Group>
              <GroupAction label={t("Remove")} destructive disabled={busy} onPress={remove} />
            </Group>
          </>
        ) : draft.kind === "card" ? (
          <>
            <VaultField
              label={t("Card number")}
              testID="vault-card-number"
              value={draft.number}
              editable={!busy}
              autoComplete="cc-number"
              textContentType="creditCardNumber"
              keyboardType="numbers-and-punctuation"
              maxLength={vaultRecordLimits.number}
              placeholder={item?.kind === "card" ? maskedVaultCard(item.last4) : undefined}
              hint={item ? t("Leave blank to keep the current number") : undefined}
              onChangeText={(number) => setDraft({ ...draft, number })}
            />
            <VaultField
              label={t("Expiry date")}
              testID="vault-card-expiry"
              value={draft.expiry}
              placeholder="MM / YY"
              autoComplete="cc-exp"
              textContentType="creditCardExpiration"
              keyboardType="numbers-and-punctuation"
              error={
                submitted && expiryIssue
                  ? expiryIssue === "format"
                    ? t("Enter an expiry date in MM / YY format")
                    : t("Enter a current card expiry date")
                  : undefined
              }
              editable={!busy}
              maxLength={vaultRecordLimits.expiry}
              onChangeText={(expiry) => setDraft({ ...draft, expiry })}
            />
            <VaultField
              label={t("Security code")}
              testID="vault-card-security-code"
              value={draft.securityCode}
              secureTextEntry={!showCode}
              autoComplete="cc-csc"
              textContentType="creditCardSecurityCode"
              keyboardType="number-pad"
              maxLength={vaultRecordLimits.securityCode}
              editable={!busy}
              hint={
                item && !draft.number.trim()
                  ? t("Leave blank to keep the security code")
                  : undefined
              }
              error={submitted && codeInvalid ? t("Enter a 3 or 4 digit security code") : undefined}
              onChangeText={(securityCode) => setDraft({ ...draft, securityCode })}
              trailing={
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={showCode ? t("Hide security code") : t("Show security code")}
                  hitSlop={8}
                  onPress={() => setShowCode(!showCode)}
                >
                  <NativeSymbol
                    ios={showCode ? "eye.slash" : "eye"}
                    android={showCode ? "eye-off-outline" : "eye-outline"}
                  />
                </Pressable>
              }
            />
            <VaultField
              label={t("Name on card (Optional)")}
              autoComplete="cc-name"
              textContentType="creditCardName"
              value={draft.holder}
              editable={!busy}
              maxLength={vaultRecordLimits.name}
              onChangeText={(holder) => setDraft({ ...draft, holder })}
            />
            <VaultField
              label={t("Nickname (Optional)")}
              testID="vault-card-nickname"
              value={draft.nickname}
              editable={!busy}
              maxLength={vaultRecordLimits.name}
              onChangeText={(nickname) => setDraft({ ...draft, nickname })}
            />
            {contactsRead.read.kind === "failed" ? (
              <LoadFailed onRetry={contactsRead.retry} />
            ) : (
              <Group>
                <NativeMenu
                  title={t("Billing address (Optional)")}
                  accessibilityLabel={t("Billing address (Optional)")}
                  accessibilityValue={billingLabel ?? t("No billing address")}
                  disabled={busy || contactsRead.read.kind !== "ready"}
                  selected={billingContactId ?? ""}
                  options={[
                    { value: "", label: t("No billing address") },
                    ...contacts.map(({ id, label }) => ({ value: id, label })),
                  ]}
                  onSelect={(value) => setDraft({ ...draft, billingContactId: value || null })}
                >
                  <Row
                    label={t("Billing address (Optional)")}
                    subline={billingLabel ?? t("No billing address")}
                    chevron
                  />
                </NativeMenu>
              </Group>
            )}
            <VaultField
              label={t("Instructions (Optional)")}
              hint={t("Bots read this to know when to use this entry")}
              value={draft.instructions}
              editable={!busy}
              maxLength={vaultRecordLimits.instructions}
              multiline
              onChangeText={(instructions) => setDraft({ ...draft, instructions })}
            />
          </>
        ) : (
          <>
            <VaultField
              label={t("Full name")}
              testID="vault-contact-name"
              value={draft.fullName}
              autoComplete="name"
              textContentType="name"
              editable={!busy}
              maxLength={vaultRecordLimits.name}
              onChangeText={(fullName) => setDraft({ ...draft, fullName })}
            />
            <VaultField
              label={t("Address")}
              value={draft.address}
              autoComplete="address-line1"
              textContentType="streetAddressLine1"
              editable={!busy}
              maxLength={vaultRecordLimits.address}
              onChangeText={(address) => setDraft({ ...draft, address })}
            />
            <VaultField
              label={t("Address line 2")}
              value={draft.addressLine2}
              autoComplete="address-line2"
              textContentType="streetAddressLine2"
              editable={!busy}
              maxLength={vaultRecordLimits.address}
              onChangeText={(addressLine2) => setDraft({ ...draft, addressLine2 })}
            />
            <VaultField
              label={t("City")}
              value={draft.city}
              autoComplete="postal-address-locality"
              textContentType="addressCity"
              editable={!busy}
              maxLength={vaultRecordLimits.name}
              onChangeText={(city) => setDraft({ ...draft, city })}
            />
            <VaultField
              label={t("State or region")}
              value={draft.region}
              autoComplete="postal-address-region"
              textContentType="addressState"
              editable={!busy}
              maxLength={vaultRecordLimits.name}
              onChangeText={(region) => setDraft({ ...draft, region })}
            />
            <CountryPicker
              value={draft.country}
              disabled={busy}
              onChange={(country) => setDraft({ ...draft, country })}
            />
            <VaultField
              label={t("Postal code")}
              value={draft.postalCode}
              autoComplete="postal-code"
              textContentType="postalCode"
              editable={!busy}
              maxLength={vaultRecordLimits.phone}
              onChangeText={(postalCode) => setDraft({ ...draft, postalCode })}
            />
            <ContactMethods
              type="phone"
              values={draft.phones}
              disabled={busy}
              onChange={(phones) => setDraft({ ...draft, phones })}
            />
            <ContactMethods
              type="email"
              values={draft.emails}
              disabled={busy}
              onChange={(emails) => setDraft({ ...draft, emails })}
            />
            <VaultField
              label={t("Label")}
              value={draft.label}
              editable={!busy}
              maxLength={vaultRecordLimits.name}
              onChangeText={(label) => setDraft({ ...draft, label })}
            />
            <VaultField
              label={t("Instructions")}
              hint={t("Bots read this to know when to use this entry")}
              value={draft.instructions}
              editable={!busy}
              maxLength={vaultRecordLimits.instructions}
              multiline
              onChangeText={(instructions) => setDraft({ ...draft, instructions })}
            />
          </>
        )}
        {editing ? (
          <VaultBotPicker
            selection={selection}
            allowAll
            label={botsLabel}
            bots={bots}
            disabled={busy}
            failed={botRead.read.kind === "failed"}
            onRetry={botRead.retry}
            onChange={(bots) => setDraft({ ...draft, bots })}
          />
        ) : null}
        <SpokenError>{error}</SpokenError>
      </ScrollView>
    </>
  );
}

function CountryPicker({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const countries = useMemo(() => vaultCountries(locale), [locale]);
  const search = query.trim().toLocaleLowerCase(locale);

  function choose(code: string) {
    onChange(code);
    setOpen(false);
  }

  return (
    <>
      <Group>
        <Row
          label={t("Country")}
          subline={vaultCountryName(value, locale) ?? t("Choose a country")}
          chevron
          disabled={disabled}
          onPress={() => {
            setQuery("");
            setOpen(true);
          }}
        />
      </Group>
      {open ? (
        <PreviewSheet title={t("Country")} onClose={() => setOpen(false)}>
          <VaultField label={t("Search")} value={query} onChangeText={setQuery} />
          <Group>
            {value && !search ? <Row label={t("Clear")} onPress={() => choose("")} /> : null}
            {countries
              .filter(
                ({ label, value }) =>
                  label.toLocaleLowerCase(locale).includes(search) ||
                  value.toLowerCase() === search,
              )
              .map(({ value, label }) => (
                <Row key={value} label={label} onPress={() => choose(value)} />
              ))}
          </Group>
        </PreviewSheet>
      ) : null}
    </>
  );
}

function ContactMethods({
  type,
  values,
  disabled,
  onChange,
}: {
  type: "email" | "phone";
  values: string[];
  disabled: boolean;
  onChange: (values: string[]) => void;
}) {
  const { t } = useI18n();
  const email = type === "email";
  const label = email ? t("Email") : t("Phone");
  return (
    <>
      {values.map((value, index) => (
        <VaultField
          key={index}
          label={index === 0 ? label : `${label} ${index + 1}`}
          testID={`vault-contact-${type}${index || ""}`}
          value={value}
          editable={!disabled}
          keyboardType={email ? "email-address" : "phone-pad"}
          autoComplete={email ? "email" : "tel"}
          textContentType={email ? "emailAddress" : "telephoneNumber"}
          maxLength={email ? vaultRecordLimits.email : vaultRecordLimits.phone}
          onChangeText={(next) =>
            onChange(values.map((current, position) => (position === index ? next : current)))
          }
          trailing={
            index > 0 ? (
              <GroupAction
                label={email ? t("Remove email") : t("Remove phone")}
                disabled={disabled}
                onPress={() => onChange(values.filter((_, position) => position !== index))}
              />
            ) : null
          }
        />
      ))}
      {values.length < vaultRecordLimits.contactMethods ? (
        <Group>
          <GroupAction
            label={email ? t("Add an email") : t("Add a phone")}
            disabled={disabled}
            onPress={() => onChange([...values, ""])}
          />
        </Group>
      ) : null}
    </>
  );
}

function createStyles() {
  const tokens = mobileTokens();
  return StyleSheet.create({
    screen: { flex: 1, backgroundColor: tokens.background },
    content: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 48, gap: 16 },
  });
}
