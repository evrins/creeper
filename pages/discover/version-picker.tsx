import { Text, token, View } from "nsh";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "shadcn-nsh";
import type { Instance } from "../../minecraft";
import { CONTENT_KINDS, type ContentKind, type ModrinthHit, type ModrinthVersion } from "../../modrinth";
import { corner } from "../../skin";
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
  const title = props.choice.hit.title;
  const kind = CONTENT_KINDS.find((entry) => entry.kind === props.choice.contentKind)?.label ?? "";
  return (
    <View
      testID="discover-version-picker"
      style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, pointerEvents: "box-none" }}
    >
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) props.onCancel();
        }}
      >
        <DialogContent width={520} accessibilityLabel="选择版本">
          <DialogHeader>
            <DialogTitle>选择版本</DialogTitle>
            <DialogDescription>{`${title} · ${kind}`}</DialogDescription>
          </DialogHeader>

          <View style={{ gap: 8 }}>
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
                  <Text style={{ fontSize: 10, fontWeight: 600, color: token("primary") }}>
                    {version.versionType === "release"
                      ? "正式版"
                      : version.versionType === "beta"
                        ? "测试版"
                        : "快照"}
                  </Text>
                  <Text style={{ fontSize: 10, color: token("muted-foreground") }}>
                    {formatDay(version.published) || "未知日期"}
                  </Text>
                </View>
                {version.name !== version.versionNumber ? (
                  <Text style={{ fontSize: 11, color: token("muted-foreground"), numberOfLines: 1 }}>{version.name}</Text>
                ) : null}
                <Text style={{ fontSize: 10, color: token("muted-foreground"), numberOfLines: 1 }}>
                  {`${version.gameVersions.slice(0, 8).join(", ") || "通用"}${
                    version.loaders.length > 0 ? ` · ${version.loaders.join(", ")}` : ""
                  }`}
                </Text>
              </View>
            ))}
          </View>

          <Text style={{ fontSize: 11, color: token("muted-foreground") }}>
            {props.choice.instance
              ? `仅显示兼容 Minecraft ${props.choice.instance.gameVersion} · ${props.choice.instance.loader} 的版本`
              : "选择整合包版本会决定新实例的 Minecraft 版本和加载器。"}
          </Text>

          <DialogFooter>
            <DialogClose variant="outline">取消</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </View>
  );
}
