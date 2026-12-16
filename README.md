# Scriptbook · 台词本

英语学习用的台词本工具。把电影、剧集里的对白按场景录进来，每天读一场，遮住台词背诵。

纯静态网页，**零构建**、无后端、无账号、免费。数据存在你自己的浏览器里。

## 功能（第一版）

- **台词本**：一本对应一部电影或一部剧集，可标注年份
- **层级**：电影 → 场景；剧集 → 季 → 集 → 场景
- **快速录入**
  - `MIKE: I'm not gonna do it.` 自动拆出角色与台词，新角色自动建立
  - 一行不写名字，自动沿用上一位说话人
  - `[A door slams shut]` 自动识别为动作描述
  - 整段对话可以一次性粘贴
  - 顶部角色按钮一点即切换，连续录同一角色不用打字
- **中英混排自动只留英文**：贴双语字幕也不用删
- **阅读**：衬线字体、可调字号（Aa 五档）、深色模式自动跟随系统
- **遮词背诵**：一键把台词遮住，只看角色名，点一下揭晓单句
- **角色筛选**：只看某个角色的台词，专练语气
- **搜索**：全文搜任何一句台词，直接跳到那一场
- **数据**：JSON 一键导出 / 导入

## 本地预览

```powershell
cd D:\Users\lizzy\Works\Projects\GitHub\EnglishLearning
node serve.js
```

浏览器打开 <http://127.0.0.1:8123>

> ⚠️ 不要用 `python -m http.server` 预览。这台机器的注册表把 `.js` 的 MIME 登记成了 `text/plain`，浏览器会拒绝执行模块脚本，页面就是白屏。`serve.js` 里显式指定了正确的 `Content-Type`，专为绕开这个问题。
>
> 也不要用双击 `index.html`（file://）的方式，存储和缓存行为会不正常。

## 发布到手机（GitHub Pages，免费）

1. 在 GitHub 新建一个仓库，名字随意（例如 `Scriptbook`），**不要**勾选 README
2. 本目录下执行：
   ```powershell
   git remote add origin https://github.com/<你的用户名>/<仓库名>.git
   git branch -M main
   git push -u origin main
   ```
3. 仓库 Settings → Pages → Source 选 `Deploy from a branch`，分支 `main`，目录 `/ (root)`，保存
4. 等 1–2 分钟，访问 `https://<你的用户名>.github.io/<仓库名>/`
5. **手机 Safari 打开这个地址 → 分享 → 添加到主屏幕**，就有独立图标、全屏、可离线

## 数据安全

数据只存在当前浏览器的 IndexedDB 里，**清除浏览器数据会丢失**。

- 建议每周点一次「导出备份」，把 JSON 文件存到网盘
- 换设备时用「导入数据」恢复
- 后续版本会加 GitHub 仓库自动同步，届时两端可共用一份数据

## 推送需要代理

国内直连 `github.com:443` 会被重置，而 git **不会**自动使用 Windows 的系统代理，所以本仓库单独配了：

```powershell
git config --local http.proxy http://127.0.0.1:20890
git config --local https.proxy http://127.0.0.1:20890
```

`20890` 来自本机 VPN 客户端。换了客户端或端口，把这两行里的端口改掉即可重新推送。
不开 VPN 时 `git push` 会超时，但这只影响更新代码——已经发布的网站和装好的 App 完全不受影响，因为它们是离线的。

## 数据安全

- 仓库里**只有代码**，台词数据全部存在浏览器本地 IndexedDB，代码里没有任何上传逻辑
- `.gitignore` 排除了 `scriptbook-*.json` 导出备份；`.git/hooks/pre-commit` 会在提交时二次拦截
- 仓库无 LICENSE，默认「保留所有权利」；Issues / Pull requests / Projects / Wiki 均已关闭

## 文件说明

| 文件 | 作用 |
|---|---|
| `index.html` | 页面外壳 |
| `app.css` | 全部样式（含深色模式） |
| `app.js` | 数据层 + 界面 + 交互 |
| `manifest.webmanifest` | 安装到桌面所需的应用信息 |
| `sw.js` | 离线缓存 |
| `icon.svg` | 图标 |

## 后续计划

- [ ] GitHub 仓库自动同步（电脑手机共用一份数据）
- [ ] 生词本：选词入卡，保留原句
- [ ] srt / ass 字幕文件导入
- [ ] 朗读（浏览器 TTS）与跟读录音
- [ ] 每日学习记录与打卡
