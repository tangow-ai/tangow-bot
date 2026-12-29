import type { VaultRecordDetail, VaultRecordKind } from "@tangow/contracts";
import { vaultRecordLimits } from "@tangow/contracts";
import { maskedVaultCard, vaultRecordDraft, vaultRecordReady } from "@tangow/core";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Alert, ScrollView, StyleSheet } from "react-native";
import {
  Group,
  GroupAction,
  LoadFailed,
  LoadingRows,
  Row,
  useFocusedRead,
} from "../components/bot-page/kit";
import { SpokenError } from "../components/bot-page/spoken-error";
import { VaultField } from "../components/vault-field";
import { rpc } from "../lib/api";
import { mobileTokens } from "../lib/appearance";
import { useI18n } from "../lib/i18n";
import { useThemedStyles } from "../lib/native";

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
  const { t } = useI18n();
  const router = useRouter();
  const styles = useThemedStyles(createStyles);
  const [editing, setEditing] = useState(!item);
  const [draft, setDraft] = useState(() => vaultRecordDraft(kind, item));
  const [billingOpen, setBillingOpen] = useState(
    Boolean(item?.kind === "card" && item.billingAddress),
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const title = item
    ? item.label || t("Card")
    : kind === "card"
      ? t("New card")
      : t("New contact details");
  const ready = vaultRecordReady(draft, Boolean(item));

  async function save() {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    try {
      const input = draft.kind === "card" ? { ...draft, number: draft.number.trim() } : draft;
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
    setBillingOpen(Boolean(item.kind === "card" && item.billingAddress));
    setError("");
    setEditing(false);
  }

  function remove() {
    if (!item || busy) return;
    Alert.alert(t("Remove {name}?", { name: title }), undefined, [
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
                  {item.billingAddress ? (
                    <Row label={t("Billing address")} subline={item.billingAddress} />
                  ) : null}
                </>
              ) : (
                <>
                  <Row label={t("Email")} subline={item.email} />
                  <Row label={t("Phone")} subline={item.phone} />
                  {item.address ? <Row label={t("Address")} subline={item.address} /> : null}
                </>
              )}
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
              secureTextEntry
              autoComplete="off"
              keyboardType="number-pad"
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
              editable={!busy}
              maxLength={vaultRecordLimits.expiry}
              onChangeText={(expiry) => setDraft({ ...draft, expiry })}
            />
            <VaultField
              label={t("Name on card (Optional)")}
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
            {billingOpen ? (
              <VaultField
                label={t("Billing address (Optional)")}
                value={draft.billingAddress}
                editable={!busy}
                maxLength={vaultRecordLimits.address}
                multiline
                onChangeText={(billingAddress) => setDraft({ ...draft, billingAddress })}
              />
            ) : (
              <Group>
                <Row
                  label={t("Add a billing address (Optional)")}
                  onPress={() => setBillingOpen(true)}
                />
              </Group>
            )}
          </>
        ) : (
          <>
            <VaultField
              label={t("Full name")}
              testID="vault-contact-name"
              value={draft.fullName}
              editable={!busy}
              maxLength={vaultRecordLimits.name}
              onChangeText={(fullName) => setDraft({ ...draft, fullName })}
            />
            <VaultField
              label={t("Email")}
              testID="vault-contact-email"
              value={draft.email}
              placeholder="name@example.com"
              editable={!busy}
              maxLength={vaultRecordLimits.email}
              keyboardType="email-address"
              onChangeText={(email) => setDraft({ ...draft, email })}
            />
            <VaultField
              label={t("Phone")}
              testID="vault-contact-phone"
              value={draft.phone}
              editable={!busy}
              maxLength={vaultRecordLimits.phone}
              keyboardType="phone-pad"
              onChangeText={(phone) => setDraft({ ...draft, phone })}
            />
            <VaultField
              label={t("Address (Optional)")}
              value={draft.address}
              editable={!busy}
              maxLength={vaultRecordLimits.address}
              multiline
              onChangeText={(address) => setDraft({ ...draft, address })}
            />
          </>
        )}
        <SpokenError>{error}</SpokenError>
      </ScrollView>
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
