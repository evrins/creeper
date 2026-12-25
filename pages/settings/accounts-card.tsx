import { signal, Text, token, View } from "nsh";
import { accountKey, NAME_LIMIT, type Account } from "../../accounts";
import { corner } from "../../skin";
import { Button, Card, TextField } from "../../ui";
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
    <Card
      title="账号"
      body="离线账号按玩家名生成 UUID；微软账号通过设备代码登录。启动页从这些账号中选择。"
      style={{ maxWidth: 620 }}
    >
      {props.accounts.length === 0 ? (
        <Text style={{ fontSize: 12, color: token("muted-foreground") }}>还没有账号，添加后才能在启动页启动游戏。</Text>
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
              <View style={{ width: 26, height: 26, borderRadius: corner(7), alignItems: "center", justifyContent: "center", backgroundColor: token("secondary") }}>
                <Text style={{ fontSize: 11, fontWeight: 700, color: token("primary") }}>{entry.name.slice(0, 1).toUpperCase()}</Text>
              </View>
              <Text style={{ flex: 1, fontSize: 13, fontWeight: 600, color: token("foreground") }}>{entry.name}</Text>
              <Text style={{ fontSize: 11, color: token("muted-foreground") }}>{entry.kind === "microsoft" ? "微软" : "离线"}</Text>
              {key === props.accountKey ? <Text style={{ fontSize: 11, color: token("primary") }}>当前</Text> : null}
              <Button
                testID={`account-remove:${index}`}
                label="移除"
                accessibilityLabel={`移除账号 ${entry.name}`}
                variant="ghost"
                size="small"
                onPress={() => props.onRemoveAccount(key)}
              />
            </View>
          );
        })
      )}

      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 10 }}>
        <TextField
          testID="account-name"
          label="玩家名"
          value={accountDraft()}
          placeholder="玩家名"
          invalid={accountProblem() !== null}
          onChange={(event) => accountDraft.set(event.value)}
          onSubmit={addAccount}
          style={{ flex: 1 }}
        />
        <Button testID="account-add" label="添加" accessibilityLabel="添加账号" variant="default" onPress={addAccount} />
      </View>
      {accountProblem() ? (
        <Text testID="account-error" style={{ fontSize: 11, color: token("destructive") }}>{accountProblem()}</Text>
      ) : (
        <Text style={{ fontSize: 11, color: token("muted-foreground") }}>离线账号最多 {NAME_LIMIT} 个字符，同名（不分大小写）视为同一个。</Text>
      )}

      {props.microsoftLogin ? (
        <MicrosoftLoginBox login={props.microsoftLogin} onLogin={props.onMicrosoftLogin} onCancel={props.onMicrosoftCancel} />
      ) : (
        <Button
          testID="account-microsoft"
          label="添加微软账号"
          accessibilityLabel="添加微软账号"
          variant="outline"
          onPress={props.onMicrosoftLogin}
          style={{ alignSelf: "flex-start" }}
        />
      )}
    </Card>
  );
}
