import { i18n } from "@lingui/core";
import { t } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { ChatMarkdown } from "@tangow/chat-ui/web";
import {
  csvToMarkdownTable,
  fileTypeLabel,
  isPreviewablePdf,
  libraryPreviewText,
} from "@tangow/core";
import { Button, Dialog, DialogClose, DialogContent, DialogTitle, Surface } from "@tangow/ui-web";
import { Download, FileText, X } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { useEffect, useRef, useState } from "react";
import type { ArtifactTarget } from "../lib/artifact-open";
import { downloadArtifact, downloadArtifactBytes, fetchArtifactBytes } from "../lib/artifact-open";
import { openPdfInTab, pdfBlobUrl, pdfOpening } from "../lib/pdf-open";

type ArtifactFileCardProps = {
  target: ArtifactTarget;
  artifactId: string;
  name: string;
  mimeType: string;
  size: number;
};

export function ArtifactFileCard(props: ArtifactFileCardProps) {
  const { t } = useLingui();
  // A PDF is read by the platform's viewer; where there is none, it stays a download.
  const pdf = isPreviewablePdf(props) && pdfOpening() !== "download";
  const markdown = props.mimeType === "text/markdown" || libraryPreviewText(props) === "csv" || pdf;
  const previewButton = useRef<HTMLButtonElement>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  async function startDownload() {
    setDownloadError(null);
    try {
      await downloadArtifact(props.target, props.artifactId, props.name, props.mimeType);
    } catch {
      setDownloadError(t`Could not download ${props.name}. Try again.`);
    }
  }

  async function openPreview() {
    if (!pdf || pdfOpening() === "dialog") return setPreviewOpen(true);
    setDownloadError(null);
    try {
      const opened = await openPdfInTab(props.name, () =>
        fetchArtifactBytes(props.target, props.artifactId),
      );
      if (!opened) await startDownload();
    } catch {
      setDownloadError(t`Could not download ${props.name}. Try again.`);
    }
  }

  if (!markdown) {
    return (
      <div className="min-w-0 max-w-full">
        <Surface className="w-link-card max-w-full overflow-hidden">
          <button
            type="button"
            onClick={() => void startDownload()}
            className="flex w-full items-center gap-3 px-4 py-3 text-start text-foreground duration-(--duration-hover) ease-quiet hover:bg-pressed/40"
          >
            <FileTile />
            <FileName name={props.name} detail={fileDetail(props)} />
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-secondary-foreground">
              <Download className="size-4" aria-hidden />
            </span>
          </button>
        </Surface>
        {downloadError ? <DownloadError message={downloadError} /> : null}
      </div>
    );
  }

  return (
    <>
      <div className="min-w-0 max-w-full">
        <Surface className="w-link-card max-w-full overflow-hidden text-start text-foreground">
          {/* One hover for the whole card: the download button sits inside it, not beside it. */}
          <div className="flex items-center duration-(--duration-hover) ease-quiet hover:bg-pressed/40">
            <button
              ref={previewButton}
              type="button"
              aria-label={t`Preview ${props.name}`}
              onClick={() => void openPreview()}
              className="flex min-w-0 flex-1 items-center gap-3 py-3 ps-4 pe-2 text-start"
            >
              <FileTile />
              <FileName name={props.name} detail={fileDetail(props)} />
            </button>
            <button
              type="button"
              aria-label={t`Download ${props.name}`}
              title={t`Download ${props.name}`}
              onClick={() => void startDownload()}
              className="me-4 grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-secondary-foreground duration-(--duration-hover) ease-quiet hover:opacity-85"
            >
              <Download className="size-4" aria-hidden />
            </button>
          </div>
        </Surface>
        {downloadError ? <DownloadError message={downloadError} /> : null}
      </div>
      <MarkdownPreviewDialog
        {...props}
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        finalFocus={previewButton}
      />
    </>
  );
}

/** The Markdown file, or the PDF in the platform's viewer, read in a dialog; `actions` sit in its header beside Download. */
export function MarkdownPreviewDialog({
  open,
  onOpenChange,
  finalFocus,
  actions,
  ...file
}: ArtifactFileCardProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  finalFocus?: RefObject<HTMLButtonElement | null>;
  actions?: ReactNode;
}) {
  // Focus rests on the window, so no control wears a focus ring until Tab.
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={popup}
        showCloseButton={false}
        initialFocus={popup}
        finalFocus={finalFocus}
        className="flex h-[min(88vh,900px)] w-[min(960px,94vw)] flex-col gap-0 overflow-hidden p-0 sm:max-w-none"
      >
        <MarkdownPreview {...file} actions={actions} />
      </DialogContent>
    </Dialog>
  );
}

function MarkdownPreview({
  target,
  artifactId,
  name,
  mimeType,
  actions,
}: ArtifactFileCardProps & {
  actions?: ReactNode;
}) {
  const { t } = useLingui();
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "ready"; bytes: Uint8Array; markdown: string }
    | { status: "pdf"; bytes: Uint8Array; url: string }
    | { status: "error"; message: string }
  >({ status: "loading" });
  const targetBotId = "botId" in target ? target.botId : undefined;
  const targetGroupId = "groupId" in target ? target.groupId : undefined;
  const targetSpaceId = target.spaceId;

  useEffect(() => {
    let cancelled = false;
    let pdfUrl: string | undefined;
    // Another file (a pile's other version) shows nothing stale while it loads.
    setState({ status: "loading" });
    const artifactTarget: ArtifactTarget =
      targetBotId !== undefined
        ? { botId: targetBotId, spaceId: targetSpaceId }
        : { groupId: targetGroupId!, spaceId: targetSpaceId };
    void fetchArtifactBytes(artifactTarget, artifactId)
      .then((bytes) => {
        if (cancelled) return;
        if (isPreviewablePdf({ name, mimeType })) {
          pdfUrl = pdfBlobUrl(bytes);
          setState({ status: "pdf", bytes, url: pdfUrl });
          return;
        }
        try {
          const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
          const markdown =
            libraryPreviewText({ name, mimeType }) === "csv"
              ? csvToMarkdownTable(text, (shown, total) => t`First ${shown} of ${total} rows`)
              : text;
          setState({ status: "ready", bytes, markdown });
        } catch {
          setState({ status: "error", message: t`This file is not valid UTF-8 Markdown.` });
        }
      })
      .catch((error) => {
        if (cancelled) return;
        setState({
          status: "error",
          message: error instanceof Error ? error.message : t`Could not load this file.`,
        });
      });
    return () => {
      cancelled = true;
      if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    };
  }, [artifactId, name, mimeType, targetBotId, targetGroupId, targetSpaceId, t]);

  return (
    <>
      {/* At phone width the opener's actions take their own row under the title. */}
      <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-1 gap-y-2 border-b border-border px-5 py-2">
        <DialogTitle className="line-clamp-2 min-w-0 flex-1 text-[14px] leading-5 font-medium text-foreground wrap-anywhere">
          {name}
        </DialogTitle>
        {actions ? (
          <div className="order-last flex w-full items-center gap-1 sm:order-none sm:w-auto">
            {actions}
          </div>
        ) : null}
        <Button
          variant="ghost"
          size="icon-lg"
          className="rounded-full text-muted-foreground"
          aria-label={t`Download ${name}`}
          title={t`Download ${name}`}
          onClick={() =>
            void (async () => {
              setDownloadError(null);
              try {
                if (state.status === "ready" || state.status === "pdf")
                  downloadArtifactBytes(name, mimeType, state.bytes);
                else await downloadArtifact(target, artifactId, name, mimeType);
              } catch {
                setDownloadError(t`Could not download ${name}. Try again.`);
              }
            })()
          }
        >
          <Download />
        </Button>
        <DialogClose
          aria-label={t`Close preview`}
          render={
            <Button variant="ghost" size="icon-lg" className="rounded-full text-muted-foreground" />
          }
        >
          <X />
        </DialogClose>
      </header>
      {downloadError ? (
        <div className="shrink-0 px-5 pt-4">
          <DownloadError message={downloadError} />
        </div>
      ) : null}
      {state.status === "pdf" ? (
        // Not sandboxed: the PDF viewer refuses a sandboxed frame. The blob is always typed PDF. The
        // viewer's own bar would title it with the blob's random address and repeat Download; the
        // page fills the width so little of the viewer's grey shows around it.
        <iframe
          src={`${state.url}#toolbar=0&navpanes=0&view=FitH`}
          title={name}
          className="min-h-0 w-full flex-1 border-0"
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <article className="mx-auto w-full max-w-[760px] px-8 py-10 text-[16px] leading-7 text-foreground sm:px-12 sm:py-12">
            {state.status === "loading" ? (
              <div className="text-muted-foreground">
                <Trans>Loading preview…</Trans>
              </div>
            ) : state.status === "error" ? (
              <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-destructive">
                {state.message}
              </div>
            ) : (
              <ChatMarkdown>{state.markdown}</ChatMarkdown>
            )}
          </article>
        </div>
      )}
    </>
  );
}

function DownloadError({ message }: { message: string }) {
  return (
    <div role="alert" className="mt-2 text-left text-[13px] text-destructive">
      {message}
    </div>
  );
}

/** "PDF · 7.2 KB": the kind a person names, never the raw MIME type. */
function fileDetail({ name, mimeType, size }: { name: string; mimeType: string; size: number }) {
  const kind = fileTypeLabel({ name, mimeType });
  return kind ? `${kind} · ${formatBytes(size)}` : formatBytes(size);
}

export function formatBytes(size: number) {
  const locale = i18n.locale || "en";
  if (size < 1024) return t`${size} B`;
  const format = (value: number) =>
    new Intl.NumberFormat(locale, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }).format(value);
  if (size < 1024 * 1024) return t`${format(size / 1024)} KB`;
  return t`${format(size / (1024 * 1024))} MB`;
}

/** The file's icon, in a well like every icon on the bot's paper. */
function FileTile() {
  return (
    <span className="grid size-10 shrink-0 place-items-center rounded-row bg-well text-foreground">
      <FileText className="size-4.5" aria-hidden />
    </span>
  );
}

function FileName({ name, detail }: { name: string; detail: string }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="line-clamp-3 text-row-name font-medium wrap-anywhere">{name}</span>
      <span className="block text-meta text-muted-foreground">{detail}</span>
    </span>
  );
}
