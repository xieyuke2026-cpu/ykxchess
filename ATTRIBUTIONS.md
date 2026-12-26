# 素材授权与出处（ATTRIBUTIONS）

ykx-chess 的代码采用 MIT 许可证（见 [LICENSE](LICENSE)）。随仓库分发的第三方素材保留各自的授权，逐项列明如下。所有素材均为允许商用/再分发的自由授权（Apache-2.0 / MIT / CC0 / CC BY / CC BY-SA / OFL / ISC），未使用任何 NC（非商用）、ND 或 GPL 系素材。

## 1. 棋子图形（84 个 SVG / 7 套 × 12 枚）

位置：`assets/pieces/<套件>/`，文件名 `wK/wQ/wR/wB/wN/wP` 与 `bK/bQ/bR/bB/bN/bP`。
来源仓库：[lichess-org/lila](https://github.com/lichess-org/lila) 的 `public/piece/<set>/` 目录，作者与协议依据 lila 的 `COPYING.md` Exceptions 清单。

| 套件 ID | 名称 | 作者 | 协议 | 来源 |
|---|---|---|---|---|
| `chessnut` | Chessnut | Alexis Luengas | Apache-2.0 | https://github.com/LexLuengas/chessnut-pieces |
| `rhosgfx` | RhosGFX | RhosGFX | CC0-1.0 | https://rhosgfx.itch.io/ |
| `fantasy` | Fantasy | Maurizio Monge | MIT | https://github.com/maurimo/chess-art |
| `spatial` | Spatial | Maurizio Monge | MIT | https://github.com/maurimo/chess-art |
| `celtic` | Celtic | Maurizio Monge | MIT | https://github.com/maurimo/chess-art |
| `kiwensuwi` | Kiwen Suwi | neverRare | CC BY 4.0 | https://github.com/neverRare |
| `firi` | Firi | James Faure | CC BY 4.0 | https://github.com/jfaure/Firi-pieceset |

## 2. 棋盘材质贴图（6 张 JPG）

位置：`assets/textures/`。来源：[ambientCG](https://ambientcg.com/)（作者 Lennart Demes），协议 **CC0-1.0**。仓库内为 512px 压缩版（原图 1K）。

| 文件 | ambientCG ID | 用途 |
|---|---|---|
| `tex_wood092.jpg` | Wood092 | 棋盘主题「木纹」 |
| `tex_wood062.jpg` | Wood062 | 木纹主题面板 |
| `tex_marble016.jpg` | Marble016 | 棋盘主题「大理石」 |
| `tex_marble006.jpg` | Marble006 | 大理石主题面板 |
| `tex_leather008.jpg` | Leather008 | 棋盘主题「皮革」 |
| `tex_fabric066.jpg` | Fabric066 | 棋盘主题「午夜」 |

来源页面形如 `https://ambientcg.com/view?id=Wood092`。

## 3. 字体（2 款，OFL-1.1）

位置：`assets/fonts/`。来源：[Google Fonts](https://github.com/google/fonts)，协议 SIL Open Font License 1.1（不得单独售卖字体文件本身；本项目内嵌使用符合许可）。

| 文件 | 字体 | 版权方 |
|---|---|---|
| `Manrope.ttf` | Manrope（可变字重） | Mikhail Sharanda |
| `Outfit.ttf` | Outfit（可变字重） | Smartsheet Inc. / Rodrigo Fuenzalida |

## 4. 界面图标（87 个 SVG，内联）

位置：`assets/js/icons.js`（内联 SVG 字符串）。来源：[Lucide](https://github.com/lucide-icons/lucide)，作者 Lucide Contributors，协议 **ISC**。

## 5. AI 头像（10 个 SVG）

位置：`assets/avatars/`，以 Unicode 码点命名（如 `avatar_1F916.svg`）。来源：[OpenMoji](https://github.com/hfg-gmuend/openmoji)，作者 Hampus Olsson、Ludwig Zeller 及 OpenMoji 贡献者，协议 **CC BY-SA 4.0**。本项目以原始形态未修改使用；再分发或衍生时请继续遵循 CC BY-SA 4.0 并署名。

## 协议全文

- MIT — https://opensource.org/license/mit
- Apache-2.0 — https://www.apache.org/licenses/LICENSE-2.0
- CC0-1.0 — https://creativecommons.org/publicdomain/zero/1.0/
- CC BY 4.0 — https://creativecommons.org/licenses/by/4.0/
- CC BY-SA 4.0 — https://creativecommons.org/licenses/by-sa/4.0/
- OFL-1.1 — https://openfontlicense.org/open-font-license-official-text/
- ISC — https://github.com/lucide-icons/lucide/blob/main/LICENSE

## 聊天审查词库

- 中文词表来自 [konsheng/Sensitive-lexicon](https://github.com/konsheng/Sensitive-lexicon)（MIT License），取广告、色情、暴恐、涉枪涉爆、政治、反动、其他分类并剔除明显误伤词，生成于 `functions/api/banned-words.js`。
- 英文词表来自 [words/cuss](https://github.com/words/cuss)（MIT License © Titus Wormer），取 sureness = 2 的词条。
