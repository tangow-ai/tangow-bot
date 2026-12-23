// Runs in Chromium. Keep clicks, fetch and frames on the same performance clock.
export function armTransition({ bot, count }) {
  window.transitionResult = new Promise((resolve) => {
    window.addEventListener(
      "click",
      () => {
        const click = performance.now();
        const elapsed = () => performance.now() - click;
        const requests = [];
        const fetch = window.fetch;
        window.fetch = async (input, init) => {
          const path = new URL(input.url ?? input, location.href).pathname;
          if (!path.startsWith("/rpc/")) return fetch(input, init);
          const request = { procedure: path.slice(5), start: elapsed(), response: null };
          requests.push(request);
          const response = await fetch(input, init);
          request.response = elapsed();
          return response;
        };
        const tasks = [];
        const observer = new PerformanceObserver((list) => tasks.push(...list.getEntries()));
        observer.observe({ type: "longtask" });

        const anchor = count - 1;
        const latest = bot === "Alpha" ? count : anchor;
        let firstMs = null;
        let confirmedMs = null;
        let emptyFrames = 0;
        let movementPx = 0;
        let anchorY;
        let previousUseful = false;
        let previousFresh = false;
        function frame() {
          const transcript = document.querySelector('main [data-testid="transcript"]');
          const rows = transcript?.querySelectorAll("[data-message-id]") ?? [];
          const bottom = rows[rows.length - 1];
          const atEnd =
            transcript &&
            transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight <= 1;
          const bounds = transcript?.getBoundingClientRect();
          const intersects = (row) => {
            const box = row.getBoundingClientRect();
            return (
              box.height > 0 &&
              box.bottom > bounds.top &&
              box.top < bounds.bottom &&
              row.checkVisibility({ opacityProperty: true, visibilityProperty: true })
            );
          };
          let visible = false;
          for (let i = rows.length - 1; i >= 0 && !visible; i--) visible = intersects(rows[i]);
          if (!visible) emptyFrames++;

          // Hit-test actual message text, including clipping by the composer or an overlay.
          function textY(seq) {
            const row = transcript.querySelector(`[data-message-id="${bot}-${seq}"]`);
            if (!row || !intersects(row)) return;
            const nodes = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
            while (nodes.nextNode()) {
              const node = nodes.currentNode;
              if (!node.textContent.includes(`${bot} update ${seq}`)) continue;
              const range = document.createRange();
              range.selectNodeContents(node);
              const { x, y, width, height } = range.getBoundingClientRect();
              const parent = node.parentElement;
              const hit = document.elementFromPoint(x + width / 2, y + height / 2);
              // A read-only preview can be inert. In that case the browser hits its
              // container instead of the text. An overlay is still a different subtree.
              const inert = parent.closest("[inert]");
              if (
                width &&
                height &&
                parent.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
                (parent.contains(hit) || (inert && hit?.contains(inert)))
              )
                return y;
            }
          }
          const target =
            location.pathname === `/app/${bot}` && bottom?.dataset.messageId.startsWith(`${bot}-`);
          const y = target ? textY(anchor) : undefined;
          if (y !== undefined && anchorY !== undefined)
            movementPx = Math.max(movementPx, Math.abs(y - anchorY));
          const useful = atEnd && y !== undefined;
          if (useful) anchorY ??= y;
          const fresh =
            useful &&
            bottom.dataset.messageId === `${bot}-${latest}` &&
            (latest === anchor || textY(latest) !== undefined) &&
            requests.some((r) => r.procedure === "threads/get" && r.response !== null);
          // Give the observed content a paint opportunity and check that it survived it.
          const ms = elapsed();
          if (previousUseful && useful) firstMs ??= ms;
          if (previousFresh && fresh) confirmedMs ??= ms;
          previousUseful = useful;
          previousFresh = fresh;
          if (confirmedMs === null ? ms < 4000 : ms < confirmedMs + 350) {
            requestAnimationFrame(frame);
            return;
          }
          window.fetch = fetch;
          tasks.push(...observer.takeRecords());
          observer.disconnect();
          const longTasks = tasks
            .filter((t) => t.duration > 50)
            .map((t) => ({ start: t.startTime - click, duration: t.duration }));
          resolve({
            click,
            requests,
            firstMs,
            confirmedMs,
            emptyFrames,
            movementPx,
            longTasks,
            error:
              !fresh || confirmedMs === null
                ? `Missing visible ${bot}-${latest} after response`
                : null,
          });
        }
        requestAnimationFrame(frame);
      },
      { capture: true, once: true },
    );
  });
}
