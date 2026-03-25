// File: widget.tsx
import { Script, Text, VStack, Widget } from "scripting"

function MyWidget() {
  return (
    <VStack padding>
      <Text>魔然方案更新</Text>
      <Text foregroundStyle={"secondaryLabel"}>点击运行脚本检查更新</Text>
    </VStack>
  )
}

async function run() {
  Widget.present(<MyWidget />)
  Script.exit()
}

run()
