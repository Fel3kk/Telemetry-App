import { supabase } from "@/lib/supabase";

type HostMessage = {
  type?: string;
  status?: string;
  reason?: string;
  sessions?: { session_id?: string | null; session_uid?: string | null }[];
  progress?: {
    phase: string;
    title: string;
    files: { name: string; status: string; msg: string }[];
  } | null;
};

/** Compatibility context, not a security sandbox: only bundled trusted code runs here. */
export function createAnalyzerRuntime(
  root: HTMLElement,
  search: string,
  onMessage: (message: HostMessage) => void,
) {
  let active = true;
  const ready: EventListenerOrEventListenerObject[] = [];
  const removers: (() => void)[] = [];
  const timers = new Set<number>();
  const intervals = new Set<number>();
  const frames = new Set<number>();
  const values = new Map<PropertyKey, unknown>();
  const invoke = (listener: EventListenerOrEventListenerObject, event: Event) => {
    if (!active) return;
    if (typeof listener === "function") listener(event);
    else listener.handleEvent(event);
  };
  const listen = (
    target: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ) => {
    if (type === "DOMContentLoaded" || type === "load") {
      ready.push(listener);
      return;
    }
    const wrapped = (event: Event) => invoke(listener, event);
    target.addEventListener(type, wrapped, options);
    removers.push(() => target.removeEventListener(type, wrapped, options));
  };
  const scopedDocument = new Proxy(document, {
    get(target, key) {
      if (key === "body" || key === "documentElement") return root;
      if (key === "getElementById")
        return (id: string) => root.querySelector(`[id="${CSS.escape(id)}"]`);
      if (key === "querySelector" || key === "querySelectorAll") return root[key].bind(root);
      if (key === "addEventListener")
        return (
          type: string,
          listener: EventListenerOrEventListenerObject,
          options?: boolean | AddEventListenerOptions,
        ) => listen(root, type, listener, options);
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const scopedWindow = new Proxy(window, {
    get(target, key) {
      if (values.has(key)) return values.get(key);
      if (key === "document") return scopedDocument;
      if (key === "parent")
        return {
          postMessage: (message: HostMessage) => {
            if (active) onMessage(message);
          },
        };
      if (key === "supabase") return { createClient: () => supabase };
      if (key === "addEventListener")
        return (
          type: string,
          listener: EventListenerOrEventListenerObject,
          options?: boolean | AddEventListenerOptions,
        ) => listen(window, type, listener, options);
      const value: unknown = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
    set(_target, key, value) {
      values.set(key, value);
      return true;
    },
  });
  const timeout = ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
    if (!active || typeof callback !== "function") return 0;
    const id = window.setTimeout(() => {
      timers.delete(id);
      if (active) callback(...args);
    }, delay);
    timers.add(id);
    return id;
  }) as typeof window.setTimeout;
  const interval = ((callback: TimerHandler, delay?: number, ...args: unknown[]) => {
    if (!active || typeof callback !== "function") return 0;
    const id = window.setInterval(() => {
      if (active) callback(...args);
    }, delay);
    intervals.add(id);
    return id;
  }) as typeof window.setInterval;
  const frame = (callback: FrameRequestCallback) => {
    if (!active) return 0;
    const id = window.requestAnimationFrame((time) => {
      frames.delete(id);
      if (active) callback(time);
    });
    frames.add(id);
    return id;
  };
  return {
    context: {
      document: scopedDocument,
      window: scopedWindow,
      location: { search },
      setTimeout: timeout,
      setInterval: interval,
      requestAnimationFrame: frame,
    },
    start() {
      ready.splice(0).forEach((listener) => invoke(listener, new Event("DOMContentLoaded")));
    },
    dispose() {
      active = false;
      removers.forEach((remove) => remove());
      timers.forEach((id) => window.clearTimeout(id));
      intervals.forEach((id) => window.clearInterval(id));
      frames.forEach((id) => window.cancelAnimationFrame(id));
      ready.length = 0;
    },
  };
}
