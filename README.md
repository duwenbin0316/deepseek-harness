# dsh-win-wasm-builder

仅包含纯开源构建脚本与补丁（无任何企业内部插件或模板），用于通过 GitHub Actions 免费 `windows-latest` 托管机编译 DeepSeek Harness `0.2.3-alpha.4` 的 Windows x64 Office WASM 0.2.4 内层桌面安装包。

## 使用步骤

1. 在 GitHub 上新建一个空仓库（例如 `dsh-win-wasm-builder`，私有或公开均可），把本目录推上去：
   ```bash
   cd /Users/duwenbin/Code/dsh-win-wasm-builder
   git remote add origin git@github.com:<你的GitHub用户名>/dsh-win-wasm-builder.git
   git push -u origin main
   ```
2. 打开 GitHub 仓库的 **Actions** 页 → 选中 **Build DSH Windows WASM Base (.exe)** → 点右上角 **Run workflow**。
3. 等待构建完成（约 10–15 分钟），在页面底部 **Artifacts** 下载 `dsh-0.2.3-alpha.4-win-x64-wasm-unsigned` 并解压得到 `dsh-0.2.3-alpha.4-win-x64-wasm-unsigned.exe`。
4. 回到 Mac 的 `dsh-work-enterprise` 目录，16 秒把全部企业插件和配置封进去：
   ```bash
   cd /Users/duwenbin/Code/dsh-work-enterprise
   node apps/installer-win/scripts/build-win.mjs --official-exe ~/Downloads/dsh-0.2.3-alpha.4-win-x64-wasm-unsigned.exe
   ```
