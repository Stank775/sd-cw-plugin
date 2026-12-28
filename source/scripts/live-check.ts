import { CharacterWorksClient } from "../src/lib/cw-client.ts";
import { normalizeHost } from "../src/lib/host.ts";

async function main(): Promise<void> {
  const input = process.argv[2];
  if (!input) {
    console.error("用法：node scripts/live-check.ts http://<控制器地址>");
    process.exitCode = 1;
    return;
  }
  const host = normalizeHost(input);
  const client = new CharacterWorksClient({ timeoutMs: 8_000 });
  console.log(`正在读取 ${host} 的网格控制器（只读，不会触发按钮）…`);
  const catalog = await client.listCatalog(host);

  let totalCells = 0;
  for (const grid of catalog.grids) {
    totalCells += grid.cells.length;
    const multi = grid.cells.filter((cell) => cell.text.split(/\r?\n/).filter(Boolean).length > 1).length;
    console.log(`  ${grid.name}: ${grid.size[0]} 列 × ${grid.size[1]} 行，${grid.cells.length} 个按钮，${multi} 个多动作按钮`);
  }
  console.log(`读取成功：${catalog.grids.length} 个网格，共 ${totalCells} 个按钮。`);
}

main().catch((error: unknown) => {
  console.error(`读取失败：${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
