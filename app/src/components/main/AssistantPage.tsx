import { Kbd } from "@/components/ui/kbd";
import { Assistant } from "../Assistant";
import { PageBody, PageHeader } from "./bits";

export function AssistantPage() {
  return (
    <>
      <PageHeader title="Assistente" />
      <PageBody>
        <div className="mx-auto max-w-2xl px-8 pt-16 pb-10">
          <h2 className="mb-1 text-xl font-semibold tracking-tight">O que você quer saber?</h2>
          <p className="mb-6 text-[13px] text-muted-foreground">
            Responde a partir das suas reuniões e notas e diz de onde tirou. Também abre com{" "}
            <Kbd>⌘⇧Espaço</Kbd> em cima de qualquer app.
          </p>
          <Assistant large autoFocusKey={1} />
        </div>
      </PageBody>
    </>
  );
}
