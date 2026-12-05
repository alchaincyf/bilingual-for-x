# 隐私政策 · 反转X

更新日期：2026-12-05

「反转X」是一个 Chrome 扩展，在 x.com 上做中英互译。它没有自己的服务器，开发者收不到你的任何数据。

## 插件会把什么发出去、发给谁

为了翻译，插件会把下面这些文字发给**你在设置里选的翻译服务**：

- 你在 x.com 页面上看到的帖子正文
- 你点发送时，回复或发帖框里的草稿；回复时，还会附上被回复那条帖子的正文，帮助翻译理解上下文

翻译服务是你自己选的，可以是 Anthropic（Claude）、OpenAI（GPT）、Google（Gemini）、DeepSeek，或你自己填写的任何 OpenAI 兼容接口。没有配置模型，或者模型出错时，插件会改用 Google 翻译（translate.googleapis.com）。这些服务按它们各自的隐私政策处理收到的文字。

插件不会发送你的 X 账号信息、cookie、私信、浏览记录，也不会读取 x.com 以外的网页。

## 存在你自己浏览器里的东西

下面这些只存在你浏览器本地（`chrome.storage.local`），不会同步，也不会上传给开发者：

- 你填写的 API key（只在调用对应的翻译服务时，作为身份验证发给那家服务）
- 各项开关和设置
- 「这些人的帖子不翻译」名单
- 已屏蔽的谩骂帖条数
- 译过的帖子和它的译文（存在插件自己的本地数据库 IndexedDB 里，只留最近三万条，用来避免同一条帖子重复翻译）

卸载插件，这些数据就一起删除。

## 权限为什么需要

- `storage`：保存上面那些设置。
- 访问 `x.com`：在页面上显示译文、在你发送前替换输入框里的文字。
- 访问各家翻译服务的接口地址：调用翻译。
- 可选的其他网址访问权限：只有你在「自定义」里填了接口地址，并点「测试连接」时，才会请求访问那一个地址。

## 没有的东西

没有统计、没有分析、没有广告、没有追踪，也不出售任何数据。

## 联系

有问题请在 GitHub 提 issue：https://github.com/alchaincyf/flip-for-x/issues

本插件与 X Corp. 没有关联。

---

# Privacy Policy · Flip for X

Last updated: 2026-11-28

Flip for X is a Chrome extension that translates between Chinese and English on x.com. It has no server of its own, and the developer receives none of your data.

**What is sent, and to whom.** To translate, the extension sends the text of posts shown to you on x.com, and, when you press send, the draft in your reply or post box (for replies, also the text of the post being replied to, as context), to the translation service **you choose in settings**: Anthropic (Claude), OpenAI (GPT), Google (Gemini), DeepSeek, or any OpenAI-compatible endpoint you enter. If no model is configured, or the model fails, it falls back to Google Translate (translate.googleapis.com). Those services handle the text under their own privacy policies. The extension does not send your X account details, cookies, DMs or browsing history, and does not read any site other than x.com.

**Stored only in your browser** (`chrome.storage.local`, not synced, never sent to the developer): your API keys (sent only to the matching translation service to authenticate), your settings, the list of accounts you keep untranslated, and the count of hidden abusive posts. Uninstalling the extension deletes them.

**Permissions.** `storage` saves your settings. Access to `x.com` shows translations and replaces the composer text before you send. Access to the translation services' API hosts makes the translation calls. Optional access to other hosts is requested only for the one custom endpoint you enter, when you press "Test connection".

**None of these:** analytics, tracking, ads, or sale of data.

**Contact:** https://github.com/alchaincyf/flip-for-x/issues

This extension is not affiliated with X Corp.
