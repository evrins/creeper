import { signal, Text, token, View } from "nsh";
import { DEFAULT_GAME_ROOT } from "../../minecraft";
import { monoFont } from "../../skin";
import { Button, Card, TextField } from "../../ui";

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
    <Card
      title="游戏目录"
      body="包含 versions 文件夹的游戏根目录；实例会从所有目录中汇总。"
      style={{ maxWidth: 620 }}
    >
      {props.gameDirs.length === 0 ? (
        <Text style={{ fontSize: 12, color: token("muted-foreground") }}>尚未添加目录，将不会显示实例。</Text>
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
            <Text style={{ flex: 1, fontSize: 12, fontFamily: monoFont(), color: token("foreground") }}>{dir}</Text>
            <Button
              testID={`game-dir-remove:${index}`}
              label="移除"
              accessibilityLabel={`移除游戏目录 ${dir}`}
              variant="ghost"
              size="small"
              onPress={() => props.onRemoveDirectory(dir)}
            />
          </View>
        ))
      )}

      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 10 }}>
        <TextField
          testID="game-dir"
          label="路径"
          value={draft()}
          placeholder="/path/to/minecraft"
          invalid={problem() !== null}
          onChange={(event) => draft.set(event.value)}
          onSubmit={() => void add()}
          style={{ flex: 1 }}
        />
        <Button testID="game-dir-add" label="添加" accessibilityLabel="添加游戏目录" variant="default" onPress={() => void add()} />
      </View>
      {problem() ? (
        <Text testID="game-dir-error" style={{ fontSize: 11, color: token("destructive") }}>{problem()}</Text>
      ) : (
        <Text style={{ fontSize: 11, color: token("muted-foreground") }}>例如 {DEFAULT_GAME_ROOT}</Text>
      )}
    </Card>
  );
}
