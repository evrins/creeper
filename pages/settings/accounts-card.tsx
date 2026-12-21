import { signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { accountKey, NAME_LIMIT, type Account } from "../../accounts";
import { buttonShadow, cardTexture, corner, panelShadow } from "../../skin";
import { MicrosoftLoginBox, type MicrosoftLogin } from "./microsoft-login";

export function AccountsCard(props: {
  accounts: Account[];
  accountKey: string;
  onAddAccount: (name: string) => string | null;
  onRemoveAccount: (key: string) => void;
  microsoftLogin: MicrosoftLogin | null;
  onMicrosoftLogin: () => void;
  onMicrosoftCancel: () => void;
}) {
  const accountDraft = signal("");
  const accountProblem = signal<string | null>(null);

  function addAccount() {
    const error = props.onAddAccount(accountDraft());
    if (error) {
      accountProblem.set(error);
      return;
    }
    accountDraft.set("");
    accountProblem.set(null);
  }

  return (
    <View
      style={{
        maxWidth: 620,
        borderRadius: corner(16),
        borderWidth: 1,
        borderColor: token("border"),
        backgroundColor: token("card"),
        backgroundImage: cardTexture(),
        boxShadow: panelShadow(),
        padding: 22,
        gap: 14,
      }}
    >
      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 15, fontWeight: 700, color: token("foreground") }}>账号</Text>
        <Text style={{ fontSize: 11, color: token("muted-foreground") }}>离线账号按玩家名生成 UUID；微软账号通过设备代码登录。启动页从这些账号中选择。</Text>
      </View>

      {props.accounts.length === 0 ? (
        <Text style={{ fontSize: 11, color: token("muted-foreground") }}>还没有账号，添加后才能在启动页启动游戏。</Text>
      ) : (
        props.accounts.map((entry, index) => {
          const key = accountKey(entry);
          return (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                paddingVertical: 8,
                borderBottomWidth: index === props.accounts.length - 1 ? 0 : 1,
                borderColor: token("border"),
              }}
            >
              <View style={{ width: 24, height: 24, borderRadius: corner(6), alignItems: "center", justifyContent: "center", backgroundColor: token("secondary") }}>
                <Text style={{ fontSize: 11, fontWeight: 700, color: token("primary") }}>{entry.name.slice(0, 1).toUpperCase()}</Text>
              </View>
              <Text style={{ flex: 1, fontSize: 13, fontWeight: 600, color: token("foreground") }}>{entry.name}</Text>
              <Text style={{ fontSize: 10, color: token("muted-foreground") }}>{entry.kind === "microsoft" ? "微软" : "离线"}</Text>
              {key === props.accountKey ? <Text style={{ fontSize: 10, color: token("primary") }}>当前</Text> : null}
              <View
                testID={`account-remove:${index}`}
                role="button"
                accessibilityLabel={`移除账号 ${entry.name}`}
                onPress={() => props.onRemoveAccount(key)}
                hoverStyle={{ backgroundColor: token("muted") }}
                style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: corner(6) }}
              >
                <Text style={{ fontSize: 11, color: token("destructive") }}>移除</Text>
              </View>
            </View>
          );
        })
      )}

      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Input
          testID="account-name"
          accessibilityLabel="玩家名"
          value={accountDraft()}
          placeholder="玩家名"
          maxLength={NAME_LIMIT}
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(event) => accountDraft.set(event.value)}
          onSubmit={addAccount}
          style={{
            flex: 1,
            height: 38,
            paddingHorizontal: 12,
            fontSize: 13,
            borderRadius: corner(9),
            borderWidth: 1,
            borderColor: token("input"),
            backgroundColor: token("background"),
            color: token("foreground"),
          }}
        />
        <View
          testID="account-add"
          role="button"
          accessibilityLabel="添加账号"
          onPress={addAccount}
          hoverStyle={{ backgroundColor: token("ring") }}
          style={{
            height: 38,
            paddingHorizontal: 16,
            borderRadius: corner(9),
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: token("primary"),
            boxShadow: buttonShadow(),
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: 700, color: token("primary-foreground") }}>添加</Text>
        </View>
      </View>
      {accountProblem() ? (
        <Text testID="account-error" style={{ fontSize: 10, color: token("destructive") }}>{accountProblem()}</Text>
      ) : (
        <Text style={{ fontSize: 10, color: token("muted-foreground") }}>离线账号最多 {NAME_LIMIT} 个字符，同名（不分大小写）视为同一个。</Text>
      )}

      {props.microsoftLogin ? (
        <MicrosoftLoginBox login={props.microsoftLogin} onLogin={props.onMicrosoftLogin} onCancel={props.onMicrosoftCancel} />
      ) : (
        <View
          testID="account-microsoft"
          role="button"
          accessibilityLabel="添加微软账号"
          onPress={props.onMicrosoftLogin}
          hoverStyle={{ backgroundColor: token("muted") }}
          style={{
            height: 38,
            alignSelf: "flex-start",
            paddingHorizontal: 16,
            borderRadius: corner(9),
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 1,
            borderColor: token("primary"),
            backgroundColor: token("background"),
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: 700, color: token("primary") }}>添加微软账号</Text>
        </View>
      )}
    </View>
  );
}
