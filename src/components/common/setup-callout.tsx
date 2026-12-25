import { AlertTriangle } from "lucide-react";

/** 키나 서버 설정이 없어 지금 실제로 못 하는 일만 보여 준다(설정 화면 맨 위). 데모로 돌아가는 기능은 넣지 않는다. */
export function SetupCallout({ needs }: { needs: Array<{ id: string; title: string; detail: string }> }) {
  if (!needs.length) return null;
  return (
    <section className="grid gap-3 rounded-xl border border-warning/40 bg-warning-soft px-4 py-4" aria-labelledby="setup-needs-title" data-testid="setup-needs">
      <h2 id="setup-needs-title" className="flex items-center gap-2 text-base font-semibold text-foreground">
        <AlertTriangle className="size-4 stroke-[1.75] text-warning" aria-hidden />
        지금 막혀 있는 설정 <span className="tabular font-medium text-muted-foreground">{needs.length}</span>
      </h2>
      <ul className="grid gap-3 text-sm">
        {needs.map((item) => (
          <li key={item.id} className="grid gap-0.5">
            <p className="font-medium text-foreground">{item.title}</p>
            <p className="max-w-[72ch] text-muted-foreground">{item.detail}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
