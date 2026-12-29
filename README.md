# dsh-win-wasm-builder

仅包含开源构建脚本与补丁，无企业内部插件或模板。GitHub Actions 使用 `windows-2022` 构建 Windows x64 桌面基础安装包，内置 Office WASM 0.2.4。

推送到 `main` 或手动运行时默认构建 `0.4.0-rc.2`。手动运行时可在 `dsh_commit` 填入下表中的官方源码提交号。DSH 0.4.0-rc.2、0.3.0-rc.4 和 0.3.0-rc.3 使用相同的 Office Kit 0.2.5，共用 `rc3.patch`。

| DSH 版本 | 官方源码提交号 |
| --- | --- |
| `0.4.0-rc.2`（默认） | `29eacede0b60be1d4943f53ab40854d55a207ffd` |
| `0.3.0-rc.4` | `22a53e17f6b4c38096bfa655da76c46f2f9887b3` |
| `0.3.0-rc.3` | `181d6850adc0aee018af2e4d66def7f42f23e3be` |
| `0.2.3-alpha.4` | `da0d9842537f4ce472691d53ad9467eaa5a0b0a8` |

## 使用步骤

1. 在 GitHub 上新建一个空仓库（例如 `dsh-win-wasm-builder`，私有或公开均可），把本目录推上去：
   ```bash
   cd /Users/duwenbin/Code/dsh-win-wasm-builder
   git remote add origin git@github.com:<你的GitHub用户名>/dsh-win-wasm-builder.git
   git push -u origin main
   ```
2. 打开 GitHub 仓库的 **Actions** 页 → 选中 **Build DSH Windows WASM Base (.exe)** → 点右上角 **Run workflow**。
3. 构建完成后，在页面底部 **Artifacts** 下载对应版本的 `dsh-<版本>-win-x64-wasm-unsigned`，解压得到同名 `.exe` 和 `SHA256SUMS.txt`。
4. 回到 Mac 的 `dsh-work-enterprise` 目录，把全部企业插件和配置封进去：
   ```bash
   cd /Users/duwenbin/Code/dsh-work-enterprise
   node apps/installer-win/scripts/build-win.mjs --official-exe ~/Downloads/dsh-0.4.0-rc.2-win-x64-wasm-unsigned.exe
   ```
