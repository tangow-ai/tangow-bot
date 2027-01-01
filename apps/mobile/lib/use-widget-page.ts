import { useState } from "react";

/** Recreate the inline document when iOS ends its process. Retry once until it paints again. */
export function useWidgetPage() {
  const [instance, setInstance] = useState(0);
  const [painted, setPainted] = useState(false);
  return {
    instance,
    painted,
    markPainted: () => setPainted(true),
    terminate: () => {
      if (instance === 0 || painted) setInstance(instance + 1);
      setPainted(false);
    },
  };
}
