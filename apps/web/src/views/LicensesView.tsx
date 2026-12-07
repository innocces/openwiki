// 法律信息（简报第 5 条）：三方组件许可、免责声明、免费模型隐私提示。
import { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { api } from "../api.ts";
import { Markdown } from "../components/Markdown.tsx";
import { Badge } from "../components/ui/badge.tsx";

interface Licenses {
  components: { component: string; version?: string; license: string; url: string; note?: string }[];
  disclaimers: string[];
  privacyNotices: Record<string, string>;
  noticesText: string;
  thirdParty: string | null;
}

export function LicensesView() {
  const { t } = useTranslation();
  const [d, setD] = useState<Licenses | null>(null);

  useEffect(() => {
    api<Licenses>("/api/licenses").then(setD).catch(() => setD(null));
  }, []);

  if (!d) return <div className="grid h-full place-items-center text-sm text-muted-foreground">{t("licenses.loading")}</div>;

  return (
    <div className="mx-auto max-w-4xl px-10 py-8">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">{t("licenses.title")}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("licenses.subtitle")}</p>
      </div>

      <div className="overflow-hidden rounded-xl border">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">
              <th className="px-4 py-2.5 font-medium">{t("licenses.colComponent")}</th>
              <th className="px-4 py-2.5 font-medium">{t("licenses.colLicense")}</th>
              <th className="px-4 py-2.5 font-medium">{t("licenses.colSource")}</th>
              <th className="px-4 py-2.5 font-medium">{t("licenses.colNote")}</th>
            </tr>
          </thead>
          <tbody>
            {d.components.map((c) => (
              <tr key={c.component} className="border-t border-border/60">
                <td className="px-4 py-2.5 font-medium">{c.component}</td>
                <td className="px-4 py-2.5"><Badge variant="outline">{c.license}</Badge></td>
                <td className="px-4 py-2.5">
                  <a href={c.url} target="_blank" rel="noreferrer" className="font-mono text-xs text-primary hover:underline">
                    {c.url.replace("https://", "")}
                  </a>
                </td>
                <td className="px-4 py-2.5 text-xs text-muted-foreground">{c.note ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <section className="mt-5 rounded-xl border bg-card px-5 py-4">
        <h2 className="mb-3 text-sm font-medium">{t("licenses.disclaimers")}</h2>
        <ul className="space-y-2.5">
          {d.disclaimers.map((x, i) => (
            <li key={i} className="flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
              <span className="mt-1.5 size-1 shrink-0 rounded-full bg-muted-foreground/50" />
              {x}
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-5 rounded-xl border bg-card px-5 py-4">
        <h2 className="mb-3 flex items-center gap-1.5 text-sm font-medium">
          <ShieldAlert className="size-4 text-chart-2" />{t("licenses.privacyTitle")}
        </h2>
        <div className="space-y-2">
          {Object.entries(d.privacyNotices).map(([k, v]) => (
            <div key={k} className="flex items-start gap-3 text-xs">
              <code className="w-64 shrink-0 font-mono text-muted-foreground">{k}</code>
              <span className="text-muted-foreground">{v}</span>
            </div>
          ))}
        </div>
        <p className="mt-3 text-[11px] text-muted-foreground">{t("licenses.privacyFootnote")}</p>
      </section>

      {d.thirdParty && (
        <section className="mt-5 rounded-xl border bg-card px-5 py-4">
          <h2 className="mb-3 text-sm font-medium">{t("licenses.thirdParty")}</h2>
          <div className="max-h-[420px] overflow-auto text-xs">
            <Markdown text={d.thirdParty} />
          </div>
        </section>
      )}
    </div>
  );
}
