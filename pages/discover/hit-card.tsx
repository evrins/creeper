import { Image, Text, token, View } from "nsh";
import type { Instance } from "../../minecraft";
import type { ModpackRecord } from "../../modpack-record";
import { formatDownloads, type ContentKind, type ModrinthHit } from "../../modrinth";
import { cardTexture, corner, panelShadow } from "../../skin";
import { Badge, Button, CreeperFace, formatDay } from "../../ui";

export function DiscoverHitCard(props: {
  hit: ModrinthHit;
  kind: ContentKind;
  newModpack: boolean;
  game: Instance | null;
  installedPack: ModpackRecord | null;
  installed: boolean;
  busy: boolean;
  anyPending: boolean;
  onInstall: () => void;
  onUpdate: () => void;
  onOpenPage: () => void;
}) {
  const hitSource = props.hit.source ?? "modrinth";
  const installedPack = () =>
    props.installedPack !== null &&
    props.installedPack.projectId === props.hit.id &&
    (props.installedPack.source ?? "modrinth") === hitSource;
  const canUpdate = () => installedPack() && props.kind === "modpack" && !props.newModpack;
  return (
    <View
      testID={`discover:${props.hit.slug}`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        padding: 12,
        borderRadius: corner(14),
        borderWidth: 1,
        borderColor: token("border"),
        backgroundColor: token("card"),
        backgroundImage: cardTexture(),
        boxShadow: panelShadow(),
        opacity: props.anyPending && !props.busy ? 0.55 : 1,
      }}
    >
      {props.hit.iconUrl ? (
        <Image
          src={props.hit.iconUrl}
          style={{ width: 44, height: 44, borderRadius: corner(11), backgroundColor: token("secondary") }}
        />
      ) : (
        <View
          style={{
            width: 44,
            height: 44,
            borderRadius: corner(11),
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: token("secondary"),
          }}
        >
          <CreeperFace size={32} />
        </View>
      )}
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text style={{ fontSize: 14, fontWeight: 700, color: token("foreground"), numberOfLines: 1 }}>{props.hit.title}</Text>
          <Text style={{ fontSize: 10, color: token("muted-foreground") }}>{`${formatDownloads(props.hit.downloads)} 次下载`}</Text>
          {props.installed ? (
            <Text testID={`discover-installed:${props.hit.slug}`} style={{ fontSize: 10, fontWeight: 600, color: token("primary") }}>
              {installedPack() && props.installedPack
                ? `已安装 ${props.installedPack.versionNumber || props.installedPack.versionId}`
                : "已安装"}
            </Text>
          ) : props.newModpack ? (
            <Text style={{ fontSize: 10, fontWeight: 600, color: token("primary") }}>新建实例</Text>
          ) : props.kind !== "mod" && props.game && props.hit.versions.includes(props.game.gameVersion) ? (
            <Text style={{ fontSize: 10, fontWeight: 600, color: token("primary") }}>{`兼容 ${props.game.gameVersion}`}</Text>
          ) : null}
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <Text testID={`discover-author:${props.hit.slug}`} style={{ fontSize: 10, color: token("muted-foreground") }}>
            {`作者 ${props.hit.author || "未知"}`}
          </Text>
          <Text testID={`discover-updated:${props.hit.slug}`} style={{ fontSize: 10, color: token("muted-foreground") }}>
            {`更新于 ${formatDay(props.hit.dateModified) || "未知"}`}
          </Text>
        </View>
        {props.hit.categories.length > 0 ? (
          <View
            testID={`discover-tags:${props.hit.slug}`}
            style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}
          >
            {props.hit.categories.map((tag) => (
              <Badge>{tag}</Badge>
            ))}
          </View>
        ) : null}
        <Text style={{ fontSize: 11, lineHeight: 15, color: token("foreground"), numberOfLines: 2 }}>{props.hit.description}</Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Button
          testID={`discover-page:${props.hit.slug}`}
          label="页面"
          accessibilityLabel={`打开 ${props.hit.title} 的页面`}
          variant="link"
          size="small"
          onPress={props.onOpenPage}
        />
        {canUpdate() ? (
          <Button
            testID={`discover-update:${props.hit.slug}`}
            label={props.busy ? "更新中…" : "更新"}
            accessibilityLabel={`更新 ${props.hit.title}`}
            accessibilityState={{ disabled: props.anyPending }}
            variant="outline"
            size="small"
            disabled={props.anyPending}
            onPress={props.onUpdate}
          />
        ) : null}
        <Button
          testID={`discover-install:${props.hit.slug}`}
          label={props.busy ? "下载中…" : props.newModpack ? "新建" : "安装"}
          accessibilityLabel={props.newModpack ? `新建实例 ${props.hit.title}` : `安装 ${props.hit.title}`}
          accessibilityState={{ disabled: props.anyPending }}
          variant="default"
          size="small"
          disabled={props.anyPending}
          onPress={props.onInstall}
        />
      </View>
    </View>
  );
}
