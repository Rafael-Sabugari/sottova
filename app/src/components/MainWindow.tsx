import { useEffect, useState } from "react";
import {
  Brain as BrainIcon,
  History as HistoryIcon,
  MessageSquare,
  Mic,
  Search,
  Settings2,
  UserRound,
} from "lucide-react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import { native } from "../lib/native";
import { StatusDot } from "./main/bits";
import { useHealth } from "./main/health";
import { AssistantPage } from "./main/AssistantPage";
import { BrainPage } from "./main/BrainPage";
import { HistoryPage } from "./main/HistoryPage";
import { NewMeetingPage } from "./main/NewMeetingPage";
import { ProfilePage } from "./main/ProfilePage";
import { SettingsPage } from "./main/SettingsPage";

export type Section = "reuniao" | "historico" | "contexto" | "cerebro" | "assistente" | "config";

type Item = { key: Section; label: string; icon: typeof Mic; shortcut: string };

const GROUPS: { title: string; items: Item[] }[] = [
  {
    title: "Reuniões",
    items: [
      { key: "reuniao", label: "Nova reunião", icon: Mic, shortcut: "1" },
      { key: "historico", label: "Histórico", icon: HistoryIcon, shortcut: "2" },
    ],
  },
  {
    title: "Conhecimento",
    items: [
      { key: "contexto", label: "Meu contexto", icon: UserRound, shortcut: "3" },
      { key: "cerebro", label: "Segundo cérebro", icon: BrainIcon, shortcut: "4" },
      { key: "assistente", label: "Assistente", icon: MessageSquare, shortcut: "5" },
    ],
  },
];
const SETTINGS: Item = { key: "config", label: "Configuração", icon: Settings2, shortcut: "," };
const ALL_ITEMS = [...GROUPS.flatMap((g) => g.items), SETTINGS];

export function MainWindow() {
  const [section, setSection] = useState<Section>("reuniao");
  const [palette, setPalette] = useState(false);
  const health = useHealth();

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key === "k") {
        e.preventDefault();
        setPalette((p) => !p);
        return;
      }
      const item = ALL_ITEMS.find((i) => i.shortcut === e.key);
      if (item) {
        e.preventDefault();
        setSection(item.key);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const go = (s: Section) => {
    setSection(s);
    setPalette(false);
  };

  const keysOk = health.config?.anthropic_configurada && health.config?.deepgram_configurada;

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <aside className="flex w-56 shrink-0 flex-col border-r bg-sidebar">
        <div className="flex h-12 items-center gap-2 px-4" data-tauri-drag-region>
          <span className="grid size-5 place-items-center rounded-[5px] bg-primary text-[11px] font-semibold text-primary-foreground">
            S
          </span>
          <span className="text-[13px] font-semibold tracking-tight">Sottova</span>
        </div>

        <div className="px-3 pb-3">
          <button
            onClick={() => setPalette(true)}
            className="flex h-8 w-full items-center gap-2 rounded-md border bg-card px-2.5 text-xs whitespace-nowrap text-muted-foreground transition-colors hover:border-input hover:text-foreground"
          >
            <Search className="size-3.5 shrink-0" />
            <span className="truncate">Buscar ou ir para…</span>
            <Kbd className="ml-auto">⌘K</Kbd>
          </button>
        </div>

        <nav className="flex flex-1 flex-col gap-4 px-3">
          {GROUPS.map((g) => (
            <div key={g.title} className="space-y-0.5">
              <div className="px-2 pb-1 text-[11px] font-medium text-faint">{g.title}</div>
              {g.items.map((item) => (
                <NavButton
                  key={item.key}
                  item={item}
                  active={section === item.key}
                  onClick={() => go(item.key)}
                />
              ))}
            </div>
          ))}
        </nav>

        <div className="space-y-0.5 border-t px-3 py-3">
          <NavButton item={SETTINGS} active={section === "config"} onClick={() => go("config")} />
          <button
            onClick={() => go("config")}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-raised"
            title="Estado do servidor local e das chaves"
          >
            <StatusDot
              tone={
                health.server === "ok" ? (keysOk ? "ok" : "warn") : health.server === "erro" ? "bad" : "off"
              }
            />
            {health.server === "carregando"
              ? "Iniciando o servidor…"
              : health.server === "erro"
                ? "Servidor fora do ar"
                : keysOk
                  ? "Pronto para ouvir"
                  : "Falta configurar chaves"}
          </button>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        {section === "reuniao" && <NewMeetingPage health={health} />}
        {section === "historico" && <HistoryPage />}
        {section === "contexto" && <ProfilePage />}
        {section === "cerebro" && <BrainPage />}
        {section === "assistente" && <AssistantPage />}
        {section === "config" && <SettingsPage health={health} />}
      </main>

      <CommandDialog
        open={palette}
        onOpenChange={setPalette}
        title="Ir para"
        description="Busque uma página ou ação"
      >
        <CommandInput placeholder="Digite um comando ou página…" />
        <CommandList>
          <CommandEmpty>Nada encontrado.</CommandEmpty>
          <CommandGroup heading="Ações">
            <CommandItem onSelect={() => go("reuniao")}>
              <Mic /> Começar uma reunião
            </CommandItem>
            <CommandItem
              onSelect={() => {
                setPalette(false);
                void native.showOverlay();
              }}
            >
              <MessageSquare /> Mostrar o overlay
              <CommandShortcut>⌃⌘H</CommandShortcut>
            </CommandItem>
            <CommandItem onSelect={() => go("config")}>
              <Settings2 /> Testar conexões
            </CommandItem>
          </CommandGroup>
          <CommandGroup heading="Ir para">
            {ALL_ITEMS.map((i) => (
              <CommandItem key={i.key} onSelect={() => go(i.key)}>
                <i.icon /> {i.label}
                <CommandShortcut>⌘{i.shortcut}</CommandShortcut>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </CommandDialog>
    </div>
  );
}

function NavButton({ item, active, onClick }: { item: Item; active: boolean; onClick: () => void }) {
  const Icon = item.icon;
  return (
    <button
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group flex h-7 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] text-muted-foreground transition-colors hover:bg-raised hover:text-foreground",
        active && "bg-raised text-foreground",
      )}
    >
      <Icon className={cn("size-4 shrink-0", active && "text-primary")} />
      {item.label}
      <span className="ml-auto text-[11px] text-faint opacity-0 group-hover:opacity-100">
        ⌘{item.shortcut}
      </span>
    </button>
  );
}
