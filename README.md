# 墨页 · Markdown 编辑器

墨页是一个使用 HTML、CSS 和原生 JavaScript 编写的网页 Markdown 编辑器。打开页面即可导入本地文档，边写边看排版效果。

## 在线预览

> 在线预览链接待添加。

示例页面 [https://dsured.github.io/moye-markdown](https://dsured.github.io/moye-markdown)

![界面预览](preview.png) 

<!-- 将截图保存到仓库根目录后，用 ![墨页的编辑与预览界面](./screenshot.png) 替换上面的占位文字 -->

## 功能

- **实时预览**　桌面端支持编辑、分栏和预览三种视图，手机端可切换编辑和预览。
- **双向定位**　移动编辑光标时，预览会定位并短暂高亮对应内容。点击预览也可以跳回对应源码。
- **文件导入和保存**　选择或拖入本地 `.md`、`.markdown`、`.mdown`、`.mkd` 文件。草稿保存在当前浏览器，编辑后可下载 Markdown 文件。
- **编辑工具**　支持标题、加粗、列表、表格等快捷格式，也可以清空文本、撤销清空，或从语法速查加载示例。
- **代码和图表**　支持代码块一键复制、常用内嵌 HTML 标签、带样式的 HTML 预览和 Mermaid 图表。
- **预览主题**　提供墨页绿、GitHub 浅色、GitHub 深色、海蓝、砖红、琥珀和极简黑白。主题菜单可提前查看色卡，浏览器会记住选择。

## 使用与部署

将项目文件上传到同一个静态站点目录，然后访问该目录的 `index.html`。无需安装依赖或运行构建命令。

打开页面后，点击「导入文件」或将 Markdown 文件拖入页面。也可以点击「语法速查 → 加载示例」，查看表格、任务清单、HTML 和 Mermaid 的写法。

| 写法 | 预览效果 |
| --- | --- |
| `html` 围栏代码块 | 显示 HTML 源码，可一键复制 |
| 直接在 Markdown 中写 `<details>`、`<sub>` 等标签 | 渲染受支持的 HTML 标签 |
| `html-preview` 围栏代码块 | 在隔离区域中渲染 HTML 和 CSS，JavaScript 执行已禁用 |
| `mermaid` 围栏代码块 | 渲染流程图、时序图等 Mermaid 图表 |

`html-preview` 是墨页扩展。将 Markdown 发到其他平台时，普通 `html` 代码块可用于分享源码。

## 项目文件

| 文件 | 用途 |
| --- | --- |
| [index.html](./index.html) | 页面入口、内置示例和语法速查 |
| [styles.css](./styles.css) | 界面布局和预览主题 |
| [app.js](./app.js) | 编辑、预览、文件与主题交互 |
| [mermaid-preview.html](./mermaid-preview.html) | Mermaid 图表的隔离渲染页面 |
| `markdown-it.js`、`dompurify.js`、`mermaid.min.js` | 随项目分发的浏览器端依赖 |

第三方依赖的许可证随项目分发。[markdown-it](./markdown-it.LICENSE.txt) · [DOMPurify](./dompurify.LICENSE.txt) · [Mermaid](./mermaid.LICENSE.txt)
