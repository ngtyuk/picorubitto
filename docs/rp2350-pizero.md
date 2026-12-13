# Waveshare RP2350-PiZero対応ロードマップ

8MiBのPSRAMを増設したWaveshare RP2350-PiZeroで、内蔵microSDから統合テストROMと
既存ゲームを実行し、mini HDMI端子からDVIで表示できることを確認した。
外付けST7789VとDVIへの[ミラー表示](#ミラー表示とクロック設定)にも正式対応した。
操作はGPIOボタン、音声は外付けアンプを使う。

## 基板仕様とPicoRubittoでの扱い

| 項目 | 回路・制約 | 初期構成 |
| --- | --- | --- |
| MCU | RP2350B、デュアルコア、内蔵SRAM 520KiB | Arm Cortex-M33、定格150MHz |
| フラッシュ | 基板上の16MiB QSPIフラッシュ、U4 | Pico SDK標準ボード定義の起動設定 |
| PSRAM | U1の増設ランド、3.3V、CS1=GP47。データとクロックをフラッシュと共用 | 8MiB、容量はSDKがチップIDから検出。QPI上限75MHz |
| microSD | SPI1でSCK=GP30、MOSI=GP31、MISO=GP40、ソフトウェアCS=GP43。4-bit SDIOのDAT0～3はGP40～43 | 既存FatFsのSPIモード。400kHzで初期化し、25MHzを上限にマウント |
| DVI | mini HDMIのデータペアはGP32–33（D2）、GP34–35（D1）、GP36–37（D0）、クロックはGP38–39 | `--display-output dvi` または `mirror` でPIO/DMAによる640×480・60Hz映像を出力 |
| USB | J4はRP2350のUSB、J2はGP28/29のPIO-USB | J4でUF2書き込み・USB CDC |
| 操作・音声 | 40ピンヘッダーからGPIO。GP42はmicroSDに接続 | GPIOボタン、PWM GP15、またはI2S GP26/27/17 |
| 電源 | USB給電、基板上にバッテリーコネクタと充電回路 | 初回はUSB給電で検証 |

基板の根拠は[Waveshare回路図](https://files.waveshare.com/wiki/RP2350-PiZero/RP2350-PiZero.pdf)と
[Waveshare Wiki](https://www.waveshare.com/wiki/RP2350-PiZero)。
GPIOの機能割り当ては[RP2350データシート](https://datasheets.raspberrypi.com/rp2350/rp2350-datasheet.pdf)
のGPIO bank 0 function selectionを参照。40ピンの物理番号は[実機ガイド](hardware.md#waveshare-rp2350-pizeroの場合)に掲載。

## PSRAMの増設

候補はAP Memoryの **APS6404L-3SQR-SN**（64Mbit＝8MiB、2.7〜3.6V、SOP-8 150mil）。
購入・実装前に手元の基板リビジョンでU1のパッド寸法、1番ピンの向き、R39（CSのプルアップ）と
C33（電源のデカップリング）の実装状態を照合する。基板の電源・USB・バッテリーを外した状態で
作業し、通電前に電源とGNDの短絡がないことを確認する。フットプリントと端子番号は
[AP Memoryデータシート](https://www.apmemory.com/en/downloadFiles/032411212009597427)を参照。

APS6404Lのリニアバースト上限は84MHz。初期UF2ではQPIの上限を75MHzに固定し、
CS1はGP47だけを使用する。容量検出後、ブート時に8MiB以上あることと先頭・末尾の
読み書きを確認する。診断UF2はさらに、VM起動前にキャッシュを迂回して
8MiB全域を2通りのアドレスパターンで検査する。PSRAM上に展開するゲームデータは
起動のたびに作り直され、セーブはmicroSDに保存する。

## 対応ロードマップ

| 段階 | 作業 | 完了条件 |
| --- | --- | --- |
| 1. 初期ファームウェア | SDKボード定義、PSRAM検出、内蔵SD、TFT・GPIO、PWM/I2Sをワークフローへ接続 | PiZeroのUF2とWASMをビルドし、WASM契約テストと実機ROM生成を通す |
| 2. 実機で起動と保存を確認 | PSRAMを実装した基板へ診断UF2と統合ROMを入れる | 冷間起動で8MiB認識と全域診断に合格し、画面、全ボタン、音声、SD読み書き、電源再投入後のSAVE復元を確認 |
| 3. 内蔵DVIで表示 | [検証用UF2とROM](#dvi検証用uf2とrom)で320×240 RGB565を640×480で2倍表示 | 色・画素位置・フレーム境界を確認し、SDアクセス、音声、2D/3Dの同時実行で映像が維持される |
| 4. USB入力と公開判定 | PIO-USBホストでHIDゲームパッドの入力を既存のボタン状態へ割り当てる | 抜き差し、長押しと同時押し、DVI・I2S・SDとの同時動作を再現し、対応機器と設定を文書化 |

段階1を完了し、段階2・3は下記の実機検証で既存ゲームの動作とSDセーブデータの
読み込みまで確認した。段階4の第1段として、J2（GP28/29）のPIO-USBホストで
Nintendo Switch Proコントローラー（有線、`0x057E:0x2009`）の入力を既存の10ボタンへ
統合した。次は252MHz／300MHzでの連続運転・抜き差し・USBシリアルログ採取を記録し、
必要に応じて純正Xboxコントローラー等へ拡張する。
SPIのSD読み込みがゲームのボトルネックと計測された場合は、
段階2の結果を基準に4-bit SDIOを別途評価する。

### PIO-USBホスト入力（段階4・第1段）

`--usb-gamepad` を指定すると、RP2350の未使用ブロックであるPIO2（SM 0〜2・Single PIO構成）、
未使用DMA 1チャネル、専用ハードウェアアラーム（1ms SOFタイマー、I2S `DMA_IRQ_0`より高優先度）を使い、
Core 0上でTinyUSBホスト（RHPORT 1）を動かす。J4のネイティブUSB（RHPORT 0）は
従来どおりUSB CDCシリアルログとして共存する。

- 必須クロック：PIO-USBは12MHzの整数倍（96MHz以上）を要するため、`--display-output dvi`／`mirror`（252MHz）または `--clock-profile pizero-300`（300MHz）と組み合わせてビルドする（TFT単独150MHzはビルド時に拒否する）。
- 既定ピン極性：`GP28=D+`、`GP29=D-`（`PIO_USB_PINOUT_DPDM`）。基板リビジョン等で逆極性が必要な場合は `--usb-pinout-dmdp`（`GP29=D+`、`GP28=D-`）で切り替えられる。
- GPIOボタンとの併用：`Game::Input` の各フレーム状態は既存のGPIOボタン状態とUSB入力状態の論理ORで合成する。USB切断時はUSB側の入力ビットを即時クリアする。
- 対応機器（第1段）：Nintendo Switch Proコントローラー有線接続（`0x057E:0x2009`）。接続時にUSBハンドシェイク（`0x80 0x02`→`0x80 0x04`）と標準フルレポート（`0x30`）・Player 1 LED点灯を自動送信する。A/Bは印字どおり（A→A、B→B）、十字キーまたは左スティック→上下左右、L/ZL→L、R/ZR→R、`+`→START、`-`→SELECTへ割り当てる。

```sh
ruby tools/build/workflow.rb engine --board waveshare_rp2350_pizero \
  --display-output dvi --audio-output i2s --usb-gamepad
```

UF2は `build/firmware-release-waveshare-rp2350-pizero-dvi-usb-gamepad-audio-i2s/pico_ruby_gaming.uf2` に出る（`--display-output mirror` や `--clock-profile pizero-300` とも組み合わせ可能）。
起動後、J4のUSB CDCログで `USB: PIO-USB host ready PIO2 ...`、J2接続時の `USB: device mounted ...`・`USB: Nintendo Switch Pro Controller detected`・`USB: Switch Pro input active` およびコントローラーのPlayer 1 LED点灯を確認し、統合テストROMの `BUTTONS` で全10ボタン・同時押し・抜き差しを検証する。

**実機結果（2026-12-13）**　8MiB増設機で300MHz（`pizero-300`）・TFT＋DVIミラーリング・
I2S音声・内蔵SDの構成に `--usb-gamepad` を有効化し、J2（`GP28=D+`、`GP29=D-`）へ
有線接続した初代Nintendo Switch Proコントローラーで問題なく操作できることを確認した。
252MHz版での比較、抜き差し・長時間の連続運転、およびJ4シリアルログ採取（通常DVI版でも
シリアル接続が不安定な環境要因あり）は未記録。

### DVIの実装構成

ボード側の映像配線はGP32〜39にあり、RP2350のHSTXはGP12〜19に出る。
DVI単独とミラーではCore 1のSIO TMDSエンコーダ、GPIOベース16のPIO1を3ステートマシン、
DMAを6チャネルとDMA IRQ1、画素クロックにGP38/39のPWMを使う。
PIO0を使う外付けI2Sと組み合わせてビルドできる。mini HDMIからはDVI映像を出力し、
音声は従来の外付けPWM/I2Sへ出す。

標準の640×480・60Hzには25.2MHzの画素クロックが必要なため、DVIの既定値はCPUを252MHz、コア電圧下限を1.20Vに
設定する。252MHzはRP2350の定格150MHzを超える。FlashとPSRAMは63MHzになるよう分周し、
冷間起動でPSRAM全域とストレージを確認する。切り分けには定格150MHzのPiZero TFT版も使える。
出典は[Waveshare DVIデモ](https://www.waveshare.com/wiki/RP2350-PiZero)と
[PicoDVIのソース](https://github.com/Wren6991/PicoDVI)。

### ミラー表示とクロック設定

PiZeroでは映像出力とクロックを独立に指定できる。既定はTFT単独で150MHz。
150MHz超は定格外。300MHzは任意の試験設定で、DVI出力時は独自の映像タイミングを使う。

| `--display-output` | `--clock-profile` 省略時 | `--clock-profile pizero-300` |
| --- | --- | --- |
| `tft` | TFT 150MHz | TFT 300MHz |
| `dvi` | DVI 252MHz | DVI 300MHz |
| `mirror` | TFT＋DVI 252MHz | TFT＋DVI 300MHz |

電源を外し、[配線表](hardware.md#waveshare-rp2350-pizeroの場合)のSPI0用5信号と
電源・GND・バックライトをST7789Vへ接続する。mini HDMIはそのまま使う。
2画面には同じゲームを表示する。TFTは320×240、DVIは縦横2倍の640×480。
ROMの変更は不要。両画面の走査開始は同期しない。

```sh
ruby tools/build/workflow.rb engine --board waveshare_rp2350_pizero --display-output mirror
```

通常版は `build/firmware-release-waveshare-rp2350-pizero-mirror/pico_ruby_gaming.uf2`。
既定の音声はPWM。MAX98357Aを使う場合は `--audio-output i2s` を追加する。

**実機結果（2026-12-13）**　8MiB増設機でDVI単独の252MHz動作、300MHzでの動作、
およびTFTとDVIの同時表示を確認した。TFTのバックライトだけが点灯した症状は、
アンプとTFTの[電源・GND配線](hardware.md#waveshare-rp2350-pizeroの場合)を見直して解消した。
その後、300MHz・I2S音声・TFT＋DVIミラーリング・GPIOボタンの構成で既存ゲームを実行し、
内蔵SDからのセーブデータ読み込みも確認した。連続運転時間は未記録。

#### PSRAM全域診断付きで比較する場合

```sh
# 同時表示を先に確認
ruby tools/build/workflow.rb engine --board waveshare_rp2350_pizero \
  --display-output mirror --clock-diagnostics
# 同じ配線・ROMで300MHzを比較
ruby tools/build/workflow.rb engine --board waveshare_rp2350_pizero \
  --display-output mirror --clock-profile pizero-300 --clock-diagnostics
```

UF2はそれぞれ `build/firmware-release-waveshare-rp2350-pizero-mirror-clock-check/` と
`build/firmware-release-waveshare-rp2350-pizero-pizero-300-mirror-clock-check/` の
`pico_ruby_gaming.uf2`。I2S版のディレクトリ名には末尾に `-audio-i2s` が付く。

1. 252MHz版で `CLOCK TEST: PASS`、`DISPLAY: mirror DVI + ST7789V SPI0`、
   `DVI: initial frame accepted by Core 1` を確認する。DVI検証ROMで両画面の色と四隅、
   動くバーを比べる。統合ROMの音声・描画と既存ゲームも試す。
2. 300MHz版はコア電圧下限1.25V、Flash・PSRAMの目標は各75MHz。
   電源を入れ直し、`CLOCK: profile=pizero-300` と全域検査を確認して同じ内容を試す。
   画素クロック30MHzで水平の空白期間を延ばし、952×525の総画素で約60.024Hzにする。
   この独自タイミングに対応しないモニターではTFTだけ映る場合がある。
3. HDMIだけ映らない場合は252MHz版と比較する。TFTだけ黒い場合は電源を切ってアンプを外し、
   電源・GND配線を切り分ける。TFTだけ乱れる場合は
   `--tft-clock 40` で比較する。TFT速度だけを変えると出力先が同じになるため、
   比較用に `--firmware-dir build/pizero-mirror-slow-spi` を指定できる。
   PSRAMエラー、再起動、音切れや映像の乱れが出たら試験を止める。
   BOOTを押しながらUSB接続し、動作確認済みのUF2に戻す。自動切替はない。

### DVI検証用UF2とROM

```sh
ruby tools/build/workflow.rb setup
ruby tools/build/workflow.rb engine --board waveshare_rp2350_pizero \
  --display-output dvi --clock-diagnostics
ruby tools/build/workflow.rb checks --dvi-only
```

1. 8MiB PSRAM増設済みPiZeroへ
   `build/firmware-release-waveshare-rp2350-pizero-dvi-clock-check/pico_ruby_gaming.uf2` を書き込む。
2. `build/tests/dvi-check/game.mrb` を検証用のFAT32カード直下へコピーし、内蔵スロットへ挿す。
   素材ファイルは不要。
3. mini HDMIとモニターを接続して冷間起動する。USB CDCで `CLOCK: profile=pizero-dvi`、
   `PSRAM: available=1 size=8388608`、`CLOCK TEST: PASS`、
   `DVI: 640x480p60`、`DVI: initial frame accepted by Core 1`、SDのマウント成功、
   `[DVI] RGB565 COLORS AUTO` を順に確認する。
   モニターには起動画面、続いてカラーバーが出る。

起動直後は約5秒ごとに下表の順で切り替わる。Aで次、Bで前へ移動するとそのパターンを保持する。
STARTで自動切替と保持を切り替える。USBシリアルに `[DVI]` とパターン名が出る。

| パターン | モニターで見る点 |
| --- | --- |
| RGB565 COLORS | 左から白・黄・シアン・緑・マゼンタ・赤・青・黒。下の赤・緑・青・白の階調が左の黒から右へ明るくなる |
| BORDER AND GRID | 白い1ピクセル枠が全辺で見える。左上が赤、右上が緑、左下が青、右下が黄。格子と中央の十字に位置ずれがない |
| 1 PX PATTERNS | 縦縞・横縞・市松模様で白黒が交互に並ぶ。DVIの2倍表示では元の1ピクセルが出力の2×2ピクセルになるため、確認時はモニター側も等倍表示にする |
| MOTION | 60fpsを目標にフレーム全体を書き換える。白いバーが左右に往復し、上下の緑マーカーと途中の白線が同じ位置で揃う |

### STEP 1の実機結果と切り分け

2026-12-13、8MiB増設機でDVI＋PWM診断版の起動を確認した。Flash・PSRAMともに
63MHz、全域検査2回に合格。SDは `CS=1 MISO=1`、398734Hzで初回の初期化に成功し、
`disk_initialize status=0x00`、`mount result=0`、転送時21MHz。検証ROMは3903バイト、
`fnv1a=49160108` で、モニターでパターンの自動切替を確認した。この結果は当該個体の
起動確認で、252MHzでの長時間安定性やI2Sの確認は含まない。

- `disk_initialize status=0x01` はカードの初期化未完了。FATやROMを読む前なので、
  まず電源を外して挿し直し、再起動時の `SD: idle` と `SD: probe` を確認する。
  初回失敗時は100kHzでCMD0を送り、再初期化を1回試みる。R1の01はアイドル応答、
  ffは応答なし。初回成功時にはprobe行は出ない。
- `status=0x00` で `mount result` が0以外なら、カードの読み出しとFAT32形式を確認する。
  マウント成功後の読み込み失敗はカード直下の `game.mrb` を確認する。
- DVIの初回フレーム受理に失敗した場合もSDの診断は行う。USBログの `frames`、
  `active_rows`、`lane` を記録する。Core 1の受理だけではモニターの同期は判定できない。

周期的な赤い走査線が出る場合はTMDSデータの供給遅れ、`DVI: frame handoff timed out` は
Core 1へのフレーム引き渡しが進んでいないことを示す。ログを保存し、別のモニターや
Waveshareのベンダーデモ、定格TFT版で接続とPSRAMの動作を切り分ける。

### STEP 2の実機結果と再現手順

2026-12-13、同じ8MiB増設機でSTEP 2の統合テストROMが問題なく動作し、
既存ゲームもプレイできたとの報告を受けた。STEP 2で使った音声方式と連続運転時間は未記録。

1. STEP 1で映像を確認したら、電源を切り、[PiZeroの配線表](hardware.md#waveshare-rp2350-pizeroの場合)
   に従って10ボタンとアンプを接続する。PWMの場合はSTEP 1のUF2をそのまま使える。
2. `ruby tools/build/workflow.rb checks` で[統合テストROM](compatibility-testing.md#実機の統合テストrom)
   を生成する。`build/tests/hardware-suite/` 内の `game.mrb` と `assets/` 一式を検証用の
   FAT32カード直下へコピーする。
3. 起動後に `RUN ALL` を選び、Aで実行する。`BUTTONS` ではSTARTを最後に押す。
4. 既存ゲームでも確認する場合は、電源を切ってゲーム用のカードに交換する。
   セーブ対応ゲームでは保存完了後に電源を入れ直し、保存時の状態を復元できるか確認する。
