import { Text, token, View } from "nsh";
import { corner, panelShadow, SKINS, type Skin } from "../../skin";

function SkinPreview(props: { skin: Skin }) {
  const minecraft = props.skin === "minecraft";
  const radius = (points: number) => (minecraft ? 0 : points);
  return (
    <View
      style={{
        height: 58,
        flexDirection: "row",
        alignItems: "center",
        gap: 9,
        padding: 9,
        borderRadius: radius(9),
        borderWidth: 1,
        borderColor: minecraft ? "#1f1f1f" : "#dde2d6",
        backgroundColor: minecraft ? "#c6c6c6" : "#f6f7f2",
        boxShadow: minecraft
          ? [
              { x: 2, y: 2, blur: 0, color: "#ffffffb3", inset: true },
              { x: -2, y: -2, blur: 0, color: "#4a4a4aa6", inset: true },
            ]
          : undefined,
      }}
    >
      <View
        style={{
          width: 26,
          height: 26,
          borderRadius: radius(7),
          backgroundColor: minecraft ? "#3f7a24" : "#2f7d3a",
        }}
      />
      <View style={{ flex: 1, gap: 5 }}>
        <View
          style={{
            width: "64%",
            height: 6,
            borderRadius: radius(999),
            backgroundColor: minecraft ? "#1f1f1f" : "#182016",
          }}
        />
        <View
          style={{
            width: "42%",
            height: 5,
            borderRadius: radius(999),
            backgroundColor: minecraft ? "#5a5a5a" : "#68705f",
          }}
        />
      </View>
      <View
        style={{
          width: 34,
          height: 20,
          borderRadius: radius(6),
          backgroundColor: minecraft ? "#3f7a24" : "#2f7d3a",
        }}
      />
    </View>
  );
}

export function SkinCard(props: { skin: Skin; onSkin: (skin: Skin) => void }) {
  return (
    <View
      testID="skin-card"
      style={{
        maxWidth: 620,
        borderRadius: corner(16),
        borderWidth: 1,
        borderColor: token("border"),
        backgroundColor: token("card"),
        boxShadow: panelShadow(),
        padding: 22,
        gap: 14,
      }}
    >
      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 15, fontWeight: 700, color: token("foreground") }}>皮肤</Text>
        <Text style={{ fontSize: 11, color: token("muted-foreground") }}>
          切换界面的外观，立即生效并自动保存。
        </Text>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
        {SKINS.map((entry) => {
          const current = entry.id === props.skin;
          return (
            <View
              testID={`skin:${entry.id}`}
              role="button"
              accessibilityLabel={`皮肤 ${entry.name}`}
              accessibilityState={{ selected: current }}
              onPress={() => props.onSkin(entry.id)}
              hoverStyle={{ backgroundColor: token("muted") }}
              style={{
                flex: 1,
                minWidth: 210,
                gap: 9,
                padding: 12,
                borderRadius: corner(10),
                borderWidth: 1,
                borderColor: current ? token("primary") : token("border"),
                backgroundColor: current ? token("background") : token("card"),
              }}
            >
              <SkinPreview skin={entry.id} />
              <View style={{ gap: 2 }}>
                <Text style={{ fontSize: 12, fontWeight: 700, color: token("foreground") }}>{entry.name}</Text>
                <Text style={{ fontSize: 10, color: token("muted-foreground") }}>{entry.detail}</Text>
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
}
