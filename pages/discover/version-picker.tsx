import { Overlay, Scroll, Text, token, View } from "nsh";
import type { Instance } from "../../minecraft";
import { CONTENT_KINDS, type ContentKind, type ModrinthHit, type ModrinthVersion } from "../../modrinth";
import { cardTexture, corner, panelShadow } from "../../skin";
import { formatDay } from "../../ui";

/** A project's versions, opened for the user to pick one to install. */
export interface VersionChoice {
  hit: ModrinthHit;
  contentKind: ContentKind;
  versions: ModrinthVersion[];
  /** The instance to install into; `null` when the install creates one. */
  instance: Instance | null;
  /** The world a datapack or world version goes into. */
  world: string | null;
}

export function VersionPickerOverlay(props: {
  choice: VersionChoice;
  onCancel: () => void;
  onSelect: (version: ModrinthVersion) => void;
}) {
  return (
    <Overlay
      testID="discover-version-picker"
      onCancel={props.onCancel}
      onPressOutside={props.onCancel}
      style={{ top: 0, left: 0, right: 0, bottom: 0, backgroundColor: "rgba(0, 0, 0, 0.35)" }}
    >
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
        <View
          style={{
            width: 680,
            padding: 20,
            gap: 14,
            borderRadius: corner(16),
            borderWidth: 1,
            borderColor: token("border"),
            backgroundColor: token("card"),
            backgroundImage: cardTexture(),
            boxShadow: panelShadow(),
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
              <Text style={{ fontSize: 20, fontWeight: 700, color: token("foreground") }}>选择版本</Text>
              <Text style={{ fontSize: 11, color: token("muted-foreground"), numberOfLines: 1 }}>
                {`${props.choice.hit.title} · ${
                  CONTENT_KINDS.find((entry) => entry.kind === props.choice.contentKind)?.label ?? ""
                }`}
              </Text>
            </View>
            <View
              testID="discover-version-cancel"
              role="button"
              accessibilityLabel="取消选择版本"
              onPress={props.onCancel}
              hoverStyle={{ backgroundColor: token("muted") }}
              style={{
                height: 32,
                paddingHorizontal: 14,
                borderRadius: corner(9),
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 1,
                borderColor: token("border"),
                backgroundColor: token("background"),
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: 600, color: token("foreground") }}>取消</Text>
            </View>
          </View>

          <Scroll testID="discover-versions" style={{ maxHeight: 420 }} contentStyle={{ gap: 8, paddingRight: 6 }}>
            {props.choice.versions.map((version) => (
              <View
                testID={`discover-version:${version.id}`}
                role="button"
                accessibilityLabel={`安装版本 ${version.versionNumber || version.name}`}
                onPress={() => props.onSelect(version)}
                hoverStyle={{ backgroundColor: token("muted") }}
                style={{
                  padding: 10,
                  gap: 4,
                  borderRadius: corner(10),
                  borderWidth: 1,
                  borderColor: token("border"),
                  backgroundColor: token("background"),
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                  <Text style={{ fontSize: 12, fontWeight: 700, color: token("foreground") }}>
                    {version.versionNumber || version.name}
                  </Text>
                  <Text style={{ fontSize: 9, fontWeight: 600, color: token("primary") }}>
                    {version.versionType === "release"
                      ? "正式版"
                      : version.versionType === "beta"
                        ? "测试版"
                        : "快照"}
                  </Text>
                  <Text style={{ fontSize: 9, color: token("muted-foreground") }}>
                    {formatDay(version.published) || "未知日期"}
                  </Text>
                </View>
                {version.name !== version.versionNumber ? (
                  <Text style={{ fontSize: 10, color: token("muted-foreground"), numberOfLines: 1 }}>{version.name}</Text>
                ) : null}
                <Text style={{ fontSize: 9, color: token("muted-foreground"), numberOfLines: 1 }}>
                  {`${version.gameVersions.slice(0, 8).join(", ") || "通用"}${
                    version.loaders.length > 0 ? ` · ${version.loaders.join(", ")}` : ""
                  }`}
                </Text>
              </View>
            ))}
          </Scroll>

          <Text style={{ fontSize: 10, color: token("muted-foreground") }}>
            {props.choice.instance
              ? `仅显示兼容 Minecraft ${props.choice.instance.gameVersion} · ${props.choice.instance.loader} 的版本`
              : "选择整合包版本会决定新实例的 Minecraft 版本和加载器。"}
          </Text>
        </View>
      </View>
    </Overlay>
  );
}
