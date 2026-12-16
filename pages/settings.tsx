import { Scroll, View } from "nsh";
import type { Account } from "../accounts";
import type { LaunchWindow } from "../minecraft";
import type { Skin } from "../skin";
import { PageHeader } from "../ui";
import { AccountsCard } from "./settings/accounts-card";
import { DirectoriesCard } from "./settings/directories-card";
import { MemoryCard } from "./settings/memory-card";
import type { MicrosoftLogin } from "./settings/microsoft-login";
import { SkinCard } from "./settings/skin-card";
import { WindowCard } from "./settings/window-card";

export type { MicrosoftLogin };

export function SettingsPage(props: {
  accounts: Account[];
  accountKey: string;
  onAddAccount: (name: string) => string | null;
  onRemoveAccount: (key: string) => void;
  microsoftLogin: MicrosoftLogin | null;
  onMicrosoftLogin: () => void;
  onMicrosoftCancel: () => void;
  gameDirs: string[];
  onAddDirectory: (path: string) => Promise<string | null>;
  onRemoveDirectory: (path: string) => void;
  memoryMb: number;
  memoryDefaultMb: number;
  memoryMaxMb: number;
  memoryIsDefault: boolean;
  totalMemoryMb: number | null;
  onMemory: (mb: number) => void;
  onMemoryCommit: () => void;
  onMemoryReset: () => void;
  window: LaunchWindow;
  onWindow: (window: LaunchWindow) => void;
  skin: Skin;
  onSkin: (skin: Skin) => void;
  onBack: () => void;
}) {
  return (
    <View style={{ flex: 1, paddingHorizontal: 30, paddingVertical: 26, gap: 18 }}>
      <PageHeader
        backTestID="settings-back"
        onBack={props.onBack}
        title="设置"
        subtitle="全局设置，对所有实例生效。"
      />

      <Scroll testID="settings-scroll" style={{ flex: 1 }} contentStyle={{ paddingBottom: 20, gap: 14 }}>
        <SkinCard skin={props.skin} onSkin={props.onSkin} />
        <AccountsCard
          accounts={props.accounts}
          accountKey={props.accountKey}
          onAddAccount={props.onAddAccount}
          onRemoveAccount={props.onRemoveAccount}
          microsoftLogin={props.microsoftLogin}
          onMicrosoftLogin={props.onMicrosoftLogin}
          onMicrosoftCancel={props.onMicrosoftCancel}
        />
        <MemoryCard
          memoryMb={props.memoryMb}
          memoryDefaultMb={props.memoryDefaultMb}
          memoryMaxMb={props.memoryMaxMb}
          memoryIsDefault={props.memoryIsDefault}
          totalMemoryMb={props.totalMemoryMb}
          onMemory={props.onMemory}
          onMemoryCommit={props.onMemoryCommit}
          onMemoryReset={props.onMemoryReset}
        />
        <WindowCard window={props.window} onWindow={props.onWindow} />
        <DirectoriesCard
          gameDirs={props.gameDirs}
          onAddDirectory={props.onAddDirectory}
          onRemoveDirectory={props.onRemoveDirectory}
        />
      </Scroll>
    </View>
  );
}
