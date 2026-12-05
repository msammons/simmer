"use client";
import { useCallback, useState } from "react";
import { THEMES, type Theme } from "@/lib/client";
import { Group, Row, Sheet } from "./ui";
import { OrderingSettings } from "./Ordering";
import { SafewaySignInSettings } from "./SafewaySignIn";

/**
 * Settings: how to send feedback, ordering, Safeway sign-in, the look, and the release. The copy to the Google Sheet left Settings (Sam, Nov 17); the export
 * still runs from the server when asked (`/api/export`).
 */
export function SettingsSheet({ theme, onTheme, onClose }: {
  theme: Theme; onTheme: (t: Theme) => void; onClose: () => void;
}) {
  const [editing, setEditing] = useState<"ordering" | "signin" | null>(null);
  const [pickingTheme, setPickingTheme] = useState(false);
  const onOrderingEdit = useCallback((on: boolean) => setEditing((cur) => (on ? "ordering" : cur === "ordering" ? null : cur)), []);
  const onSignInEdit = useCallback((on: boolean) => setEditing((cur) => (on ? "signin" : cur === "signin" ? null : cur)), []);
  const now = THEMES.find((t) => t.id === theme) ?? THEMES[0];
  return (
    <Sheet label="Settings" title="Settings" onClose={onClose}>
      <div className="space-y-5 pb-2">
        {/* How Feedback is opened (Sam, Nov 24): a plain line, the same whatever the state. */}
        {!editing && <p className="px-4 t-sub text-muted">Hold the Settings button on any screen to send feedback.</p>}
        {editing !== "signin" && <OrderingSettings onEditingChange={onOrderingEdit} />}
        {editing !== "ordering" && <SafewaySignInSettings onEditingChange={onSignInEdit} />}
        {/* The look, last (Sam, Nov 24): one row opening a picker sheet. */}
        {!editing && (
          <>
            <Group header="Look">
              <Row title="Theme" value={now.label} accessory="chevron" onClick={() => setPickingTheme(true)}
                lead={<span className="block size-7 rounded-full" style={{ background: now.swatch }} aria-hidden />} />
            </Group>
            {/* The release, as YY.M.D (Nov 11: the last line of Settings in every studio app). */}
            <p className="px-4 text-center t-foot text-muted">{process.env.NEXT_PUBLIC_VERSION}</p>
          </>
        )}
      </div>
      {pickingTheme && (
        <Sheet label="Theme" title="Theme" onClose={() => setPickingTheme(false)}>
          <div className="pb-2">
            <Group listRole="radiogroup" listLabel="Theme">
              {THEMES.map((t) => (
                <Row key={t.id} title={t.label} role="radio" checked={t.id === theme} accessory="check"
                  lead={<span className="block size-7 rounded-full" style={{ background: t.swatch }} aria-hidden />}
                  onClick={() => { onTheme(t.id); setPickingTheme(false); }} />
              ))}
            </Group>
          </div>
        </Sheet>
      )}
    </Sheet>
  );
}
