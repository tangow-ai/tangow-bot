import { useLingui } from "@lingui/react/macro";
import type { AgentClient } from "@tangow/chat-ui/external-agents";
import {
  agentAccess,
  agentClients,
  agentDates,
  agentHelp,
  agentSetup,
  claudeConnectors,
} from "@tangow/chat-ui/external-agents";
import type { ExternalAgent } from "@tangow/contracts";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  buttonVariants,
  DialogTitle,
  SegmentedControl,
  SettingRow,
  Skeleton,
} from "@tangow/ui-web";
import { ArrowUpRight } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { rpc } from "../lib/rpc";
import { BackCapsule } from "./BackCapsule";
import { SettingsGroup } from "./bot-page/page-kit";
import { usePushedFocus } from "./use-pushed-focus";

function useAgent(agent: ExternalAgent) {
  const { t, i18n } = useLingui();
  const { spaceName } = agent;
  return {
    name: agent.clientName?.trim() || t`Unnamed agent`,
    access: agentAccess(
      agent,
      {
        label: t`Read your memory`,
        subline: t`Your memories and your conversations with your bots, in all your spaces.`,
      },
      {
        label: t`Configure ${spaceName}`,
        subline: t`View, create and update your bots, channels, routines and skills in this space.`,
      },
    ),
    dates: agentDates(agent, i18n.locale, t`Today`, t`Never used`),
  };
}

function AgentRow({ agent, open }: { agent: ExternalAgent; open: () => void }) {
  const { name, access, dates } = useAgent(agent);
  return (
    <SettingRow
      label={name}
      subline={access.map((row) => row.label).join(" · ")}
      className="wrap-anywhere"
      value={dates.summary}
      chevron
      data-opens={agent.id}
      onClick={open}
    />
  );
}

export function ExternalAgentsSettings({
  closeButton,
  phone,
  settingsBack,
  onBack,
}: {
  closeButton: ReactNode;
  phone: boolean;
  settingsBack: RefObject<HTMLButtonElement | null>;
  onBack: () => void;
}) {
  const { t } = useLingui();
  const root = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [agents, setAgents] = useState<ExternalAgent[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [page, setPage] = useState<string | null>(null);
  const back = usePushedFocus(page, root);
  const request = useRef(0);
  const known = useRef(new Set<string>());
  const loadError = useRef<HTMLParagraphElement>(null);

  const refresh = useCallback(async () => {
    const current = ++request.current;
    try {
      const next = await rpc.oauthGrants.list();
      if (current !== request.current) return;
      setFailed(false);
      const added = next.some((agent) => !known.current.has(agent.id));
      known.current = new Set(next.map((agent) => agent.id));
      setAgents(next);
      setPage((open) =>
        (open === "connect" && !added && next.length > 0) || next.some((agent) => agent.id === open)
          ? open
          : null,
      );
    } catch {
      if (current === request.current) setFailed(true);
    }
  }, []);
  useEffect(() => {
    void refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);
  useEffect(() => {
    if (failed) loadError.current?.focus();
  }, [failed]);

  const selected = agents?.find((agent) => agent.id === page);
  const connect = page === "connect" || agents?.length === 0;
  const list = agents && agents.length > 0 && !page;
  const heading = selected
    ? selected.clientName?.trim() || t`Unnamed agent`
    : connect
      ? t`Connect an agent`
      : t`External agents`;

  return (
    <div ref={root} className="flex min-h-0 flex-1 flex-col">
      <div className="px-6 pt-5 sm:px-8 sm:pt-7">
        {phone || page ? (
          <div className="mb-2 flex items-center">
            {page ? (
              <BackCapsule
                ref={back}
                className="-ms-2"
                label={t`External agents`}
                onClick={() => setPage(null)}
              />
            ) : (
              <BackCapsule
                ref={settingsBack}
                className="-ms-2"
                label={t`Settings`}
                onClick={onBack}
              />
            )}
            {phone ? closeButton : null}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <DialogTitle
            ref={title}
            tabIndex={-1}
            className="min-w-0 flex-1 wrap-anywhere text-2xl font-medium outline-none"
          >
            {heading}
          </DialogTitle>
          {list ? (
            <Button
              data-opens="connect"
              size="lg"
              onClick={() => setPage("connect")}
            >{t`Connect an agent`}</Button>
          ) : null}
          {phone ? null : closeButton}
        </div>
      </div>
      <div
        key={page}
        className="rk-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-6 pt-5 sm:px-8 sm:pb-8"
      >
        {failed ? (
          <div className="mb-3 flex flex-col items-start gap-3">
            <p
              role="alert"
              ref={loadError}
              tabIndex={-1}
              className="text-muted-foreground outline-none"
            >{t`Couldn't load external agents.`}</p>
            <Button
              variant="secondary"
              onClick={() => {
                setFailed(false);
                void refresh();
              }}
            >{t`Retry`}</Button>
          </div>
        ) : null}
        {!agents && !failed ? <Skeleton className="h-12.5 w-full rounded-card" /> : null}
        {list ? (
          <SettingsGroup>
            {agents.map((agent) => (
              <AgentRow key={agent.id} agent={agent} open={() => setPage(agent.id)} />
            ))}
          </SettingsGroup>
        ) : null}
        {connect ? <ConnectAgent /> : null}
        {selected ? (
          <AgentDetail
            agent={selected}
            revoked={() => {
              request.current++;
              setAgents((current) => current?.filter((agent) => agent.id !== selected.id) ?? null);
              setPage(null);
              requestAnimationFrame(() => title.current?.focus());
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

function ConnectAgent() {
  const { t, i18n } = useLingui();
  const [client, setClient] = useState<AgentClient>("Claude Code");
  const [endpoint, setEndpoint] = useState<string | null>();
  const [copy, setCopy] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    void rpc.oauthGrants.endpoint().then(setEndpoint, () => setEndpoint(null));
  }, []);
  const text = agentSetup(client, endpoint ?? null);
  return (
    <>
      <SegmentedControl<AgentClient>
        className="mb-4 w-full max-md:*:px-1"
        aria-label={t`Connect an agent`}
        options={agentClients.map((value) => ({
          value,
          label: value === "Other" ? t`Other` : value,
        }))}
        value={client}
        onValueChange={(next) => {
          setClient(next);
          setCopy(null);
        }}
      />
      {endpoint === undefined ? (
        <Skeleton className="h-12.5 rounded-card" />
      ) : text ? (
        <>
          <SettingsGroup>
            <div className="flex items-start gap-3 p-3 ps-3.5">
              <code
                className="min-w-0 flex-1 wrap-anywhere text-balance font-mono text-meta"
                dir="ltr"
              >
                {text}
              </code>
              <Button
                size="lg"
                variant="secondary"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(text);
                    setCopy("copied");
                  } catch {
                    setCopy("failed");
                  }
                }}
              >
                {copy === "copied" ? t`Copied` : t`Copy`}
              </Button>
            </div>
          </SettingsGroup>
          {copy === "failed" ? (
            <p role="alert" className="mt-2 text-meta text-destructive">{t`Couldn't copy.`}</p>
          ) : null}
          <p className="mt-2.5 text-meta text-muted-foreground">
            {i18n._(agentHelp(client, false))}
          </p>
          {client === "Claude" ? (
            <a
              className={buttonVariants({ variant: "secondary", size: "lg", className: "mt-3" })}
              href={claudeConnectors}
              target="_blank"
              rel="noreferrer"
            >
              {t`Open Claude`}
              <ArrowUpRight />
            </a>
          ) : null}
        </>
      ) : (
        <p className="text-meta text-muted-foreground">
          {endpoint && client === "Claude"
            ? t`Claude can't reach this server over the internet.`
            : t`Unavailable`}
        </p>
      )}
    </>
  );
}

function AgentDetail({ agent, revoked }: { agent: ExternalAgent; revoked: () => void }) {
  const { t } = useLingui();
  const { name: revokingName, access, dates } = useAgent(agent);
  const time = dates.shortLastUsed;
  const [open, setOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);
  const error = useRef<HTMLParagraphElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (failed) error.current?.focus();
  }, [failed]);
  async function revoke() {
    setSubmitting(true);
    setFailed(false);
    try {
      await rpc.oauthGrants.revoke({ grantId: agent.id });
      revoked();
    } catch {
      setSubmitting(false);
      setFailed(true);
    }
  }
  return (
    <div className="space-y-4">
      <SettingsGroup>
        {access.map((row) => (
          <SettingRow key={row.label} {...row} className="wrap-anywhere" />
        ))}
      </SettingsGroup>
      <SettingsGroup>
        <SettingRow label={t`Connected`} value={dates.connected} />
        <SettingRow
          label={t`Last used`}
          value={dates.usedToday ? t`Today at ${time}` : dates.lastUsed}
        />
      </SettingsGroup>
      <Button
        ref={trigger}
        size="lg"
        variant="secondary"
        className="text-destructive"
        onClick={() => setOpen(true)}
      >{t`Revoke access`}</Button>
      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          if (submitting) return;
          setOpen(next);
          setFailed(false);
          if (!next) requestAnimationFrame(() => trigger.current?.focus());
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="wrap-anywhere">{t`Revoke access for ${revokingName}?`}</AlertDialogTitle>
          </AlertDialogHeader>
          {failed ? (
            <p
              role="alert"
              ref={error}
              tabIndex={-1}
              className="text-meta text-destructive outline-none"
            >{t`Couldn't revoke access.`}</p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={submitting}>{t`Cancel`}</AlertDialogCancel>
            <Button
              variant="destructive"
              disabled={submitting}
              aria-busy={submitting}
              onClick={revoke}
            >{t`Revoke`}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
