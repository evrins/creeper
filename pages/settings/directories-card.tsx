import { signal, Text, token, View } from "nsh";
import { Input } from "nsh/base";
import { DEFAULT_GAME_ROOT } from "../../minecraft";
import { buttonShadow, cardTexture, corner, monoFont, panelShadow } from "../../skin";

export function DirectoriesCard(props: {
  gameDirs: string[];
  onAddDirectory: (path: string) => Promise<string | null>;
  onRemoveDirectory: (path: string) => void;
}) {
  const draft = signal("");
  const problem = signal<string | null>(null);

  async function add() {
    const error = await props.onAddDirectory(draft());
    if (error) {
      problem.set(error);
      return;
    }
    draft.set("");
    problem.set(null);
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
        <Text style={{ fontSize: 15, fontWeight: 700, color: token("foreground") }}>游戏目录</Text>
        <Text style={{ fontSize: 11, color: token("muted-foreground") }}>
          包含 versions 文件夹的游戏根目录；实例会从所有目录中汇总。
        </Text>
      </View>

      {props.gameDirs.length === 0 ? (
        <Text style={{ fontSize: 11, color: token("muted-foreground") }}>尚未添加目录，将不会显示实例。</Text>
      ) : (
        props.gameDirs.map((dir, index) => (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingVertical: 8,
              borderBottomWidth: index === props.gameDirs.length - 1 ? 0 : 1,
              borderColor: token("border"),
            }}
          >
            <Text style={{ flex: 1, fontSize: 11, fontFamily: monoFont(), color: token("foreground") }}>{dir}</Text>
            <View
              testID={`game-dir-remove:${index}`}
              role="button"
              accessibilityLabel={`移除游戏目录 ${dir}`}
              onPress={() => props.onRemoveDirectory(dir)}
              hoverStyle={{ backgroundColor: token("muted") }}
              style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: corner(6) }}
            >
              <Text style={{ fontSize: 11, color: token("destructive") }}>移除</Text>
            </View>
          </View>
        ))
      )}

      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Input
          testID="game-dir"
          accessibilityLabel="游戏目录路径"
          value={draft()}
          placeholder="/path/to/minecraft"
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(event) => draft.set(event.value)}
          onSubmit={() => void add()}
          style={{
            flex: 1,
            height: 38,
            paddingHorizontal: 12,
            fontSize: 12,
            fontFamily: monoFont(),
            borderRadius: corner(9),
            borderWidth: 1,
            borderColor: token("input"),
            backgroundColor: token("background"),
            color: token("foreground"),
          }}
        />
        <View
          testID="game-dir-add"
          role="button"
          accessibilityLabel="添加游戏目录"
          onPress={() => void add()}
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
      {problem() ? (
        <Text testID="game-dir-error" style={{ fontSize: 10, color: token("destructive") }}>{problem()}</Text>
      ) : (
        <Text style={{ fontSize: 10, color: token("muted-foreground") }}>例如 {DEFAULT_GAME_ROOT}</Text>
      )}
    </View>
  );
}
