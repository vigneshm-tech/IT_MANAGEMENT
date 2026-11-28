"use client";

import { AnimatePresence, motion } from "framer-motion";
import { Check, Copy, Download } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import {
  AGENT_TARGETS,
  agentDownloadPath,
  agentInstallCommand,
  type AgentArch,
  type AgentPlatform,
} from "@/lib/agents/targets";

/**
 * "Download agent", next to the bell.
 *
 * One agent per server, installed as a service. The popup asks the only two
 * questions an installer has to answer — which operating system, which
 * processor — and then gives a file and the one command that installs it.
 *
 * Nothing here is required to use the portal: the agent is how a server reports
 * itself, and a workspace with none simply has no server data.
 */
export function AgentDownloadButton() {
  const [open, setOpen] = useState(false);
  const [platform, setPlatform] = useState<AgentPlatform>("windows");
  const [arch, setArch] = useState<AgentArch>("amd64");
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);

  useEffect(() => setOrigin(window.location.origin), []);

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      if (!shellRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const target = useMemo(
    () => AGENT_TARGETS.find((item) => item.os === platform && item.arch === arch) ?? AGENT_TARGETS[0],
    [platform, arch],
  );

  const command = origin ? agentInstallCommand(target, origin) : "";

  async function copy() {
    if (!command) return;
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // A browser that refuses the clipboard still shows the command to select.
    }
  }

  return (
    <div className="relative" ref={shellRef}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-label="Download the server agent"
        title="Download the server agent"
        className={clsx(
          "flex h-9 items-center gap-1.5 rounded-md px-2 text-muted transition hover:bg-[#f5f7fb] hover:text-navy",
          open && "bg-[#f5f7fb] text-navy",
        )}
      >
        <Download className="h-4 w-4" aria-hidden />
        <span className="hidden text-[12px] xl:inline">Agent</span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.15 }}
            className="absolute right-0 top-full z-50 mt-2 w-[340px] rounded-md border border-line bg-surface p-4 shadow-[0_18px_40px_-24px_rgba(23,44,82,0.45)]"
          >
            <p className="text-[12.5px] font-semibold text-navy">Server agent</p>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted">
              One agent per server, installed as a service. The portal tells it when to collect.
            </p>

            <p className="mt-3 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">
              Operating system
            </p>
            <div className="mt-1 grid grid-cols-2 gap-1.5">
              {(["windows", "linux"] as AgentPlatform[]).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setPlatform(value)}
                  aria-pressed={platform === value}
                  className={clsx(
                    "h-8 rounded border text-[12px] font-medium transition",
                    platform === value
                      ? "border-navy bg-navy text-white"
                      : "border-line bg-surface text-navy hover:bg-[#f5f7fb]",
                  )}
                >
                  {value === "windows" ? "Windows" : "Linux"}
                </button>
              ))}
            </div>

            <p className="mt-3 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">
              Processor
            </p>
            <div className="mt-1 grid grid-cols-2 gap-1.5">
              {(["amd64", "arm64"] as AgentArch[]).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setArch(value)}
                  aria-pressed={arch === value}
                  className={clsx(
                    "h-8 rounded border text-[12px] font-medium transition",
                    arch === value
                      ? "border-navy bg-navy text-white"
                      : "border-line bg-surface text-navy hover:bg-[#f5f7fb]",
                  )}
                >
                  {value === "amd64" ? "AMD (x64)" : "ARM (arm64)"}
                </button>
              ))}
            </div>

            <p className="mt-2 text-[11px] text-muted">{target.note}</p>

            <a
              href={agentDownloadPath(platform, arch)}
              download={target.file}
              className="mt-3 flex h-9 w-full items-center justify-center gap-2 rounded-md bg-gold text-[12.5px] font-semibold text-navy transition hover:brightness-[0.97]"
            >
              <Download className="h-4 w-4" aria-hidden />
              Download {target.file}
            </a>

            <div className="mt-3">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">
                  Install
                </p>
                <button
                  type="button"
                  onClick={copy}
                  className="flex items-center gap-1 text-[11px] text-navy-soft transition hover:text-navy"
                >
                  {copied ? <Check className="h-3 w-3" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />}
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
              <pre className="mt-1 max-h-[132px] overflow-auto rounded border border-line bg-[#f7f9fc] p-2 text-[10.5px] leading-relaxed text-navy-soft">
                <code>{command || "…"}</code>
              </pre>
              <p className="mt-2 text-[10.5px] leading-relaxed text-muted">
                Replace <code className="text-navy-soft">&lt;your tt_ key&gt;</code> with a key from
                Settings → Developers marked “Report as a server agent”.
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
