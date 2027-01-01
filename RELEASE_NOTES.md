### 改善 / Improvements

- テキストを作成・変更するツールを使っても、Illustrator が前面に出なくなりました。別の作業をしながら使えます。トンボの作成など、メニューの機能を使う一部のツールでは、これまでどおり前面に出ます / Tools that create or change text no longer bring Illustrator to the front, so you can keep working in another app. A few tools that use menu commands, such as creating crop marks, still do（@ruchirguitar さんのコントリビューション）
- オブジェクトの ID を、「属性」パネルのメモではなく、画面に出ないタグに保存するようにしました。これまでに付いた ID はそのまま使えます。この版で新しく付いた ID は、1.14.0 以前では読めません / Object IDs are now stored in a hidden tag instead of the object's note (Attributes panel). IDs assigned by earlier versions keep working, but IDs assigned by this version cannot be read by 1.14.0 or earlier

### バグ修正 / Bug Fixes

- ドキュメントを読み取るだけで、他のプラグインがオブジェクトのメモに保存したデータ（LaTeX2AI の数式など）が壊れる問題を直しました。1.14.0 以前で壊れたメモも、この版のツールがそのオブジェクトを読み取ると元の内容に戻ります。戻ったあとはドキュメントを保存してください / Fixed data that other plugins keep in object notes (such as LaTeX2AI equations) being corrupted just by reading a document. Notes already damaged by 1.14.0 or earlier are restored when a tool in this version reads the object; save the document afterwards to keep the repair（@GLY2024 さんの報告）
- `.ai` を保存すると、カラープロファイルの埋め込みが外れる問題を直しました。上書き保存では、旧バージョン形式や PDF 互換の有無などの保存設定も保たれます。**1.14.0 以前で保存したファイルは、プロファイルが外れている可能性があります。** 保存し直しても戻らないので、開いて「編集」>「プロファイルの指定」で確認し、必要なら指定し直してください / Fixed saving an `.ai` file dropping its embedded color profile. Saving in place now also keeps the file's own settings, such as a legacy format or PDF compatibility. **Files saved with 1.14.0 or earlier may have lost their profile.** Saving again does not bring it back, so open them, check Edit > Assign Profile, and reassign the profile if needed
- macOS で Illustrator が背面にあると、保存・閉じる・テキスト作成などが止まり、時間切れになる問題を直しました。ツールの実行中だけ Illustrator の警告ダイアログを表示しないようにし、終わると元の設定に戻します / Fixed saving, closing and creating text hanging until they timed out on macOS while Illustrator was in the background. Illustrator's alert dialogs are turned off only while a tool runs, then put back to your setting（@zzy123-web さんの報告）
- `save_document` の別名保存で、保存先のフォルダが無いと「別名で保存」パネルが開いて止まる問題を直しました。保存せずにエラーを返します / Fixed `save_document` (save as) opening the Save As panel and hanging when the destination folder does not exist. It now returns an error without saving
- PNG / JPG のファイル名に空白があると、空白が `-` に変わって保存され、失敗と報告されたり、別のファイルを上書きしたりする問題を直しました / Fixed PNG / JPG exports with spaces in the file name being saved with `-` instead, which was reported as a failure and could overwrite another file（@ruchirguitar さんのコントリビューション）
- `modify_object` でテキストを書き換えると、改行のつもりの `\n` がそのまま文字として入ることがある問題を直しました / Fixed `modify_object` sometimes putting a visible `\n` in the text instead of a line break（@ruchirguitar さんのコントリビューション）
- `modify_object` で中央揃えや右揃えの文字を左揃えに戻そうとしても、成功と返るのに変わらない問題を直しました。このとき、見た目に影響しない 0.01pt の段落後のアキが付くことがあります / Fixed `modify_object` reporting success without changing anything when setting centered or right-aligned text back to left. This may add an invisible 0.01 pt of space after the paragraph（@ruchirguitar さんのコントリビューション）
- リンクした PDF を埋め込むと、成功しているのにエラーになる問題を直しました（`manage_linked_images`・`place_image`）。PDF は編集できるパスと文字のグループになります。埋め込みでメモが失われたときは警告します / Fixed embedding a linked PDF being reported as an error even though it worked (`manage_linked_images`, `place_image`). The PDF becomes a group of editable paths and text, and you get a warning if the object's note was lost（@GLY2024 さんの報告）

### ドキュメント / Docs

- README とプライバシーポリシーの、オブジェクトの ID の保存場所の説明を更新しました / Updated the README and privacy policy to describe where object IDs are stored

### Special Thanks

- @GLY2024 — #84 の詳細な不具合報告と原因の調査 / for the detailed report and root-cause analysis in #84
- @zzy123-web — #66 の不具合報告 / for reporting #66
- @ruchirguitar — 前面化の解消、ファイル名の空白、左揃え、改行の PR（#70・#71・#75・#76） / for the PRs on background text editing, file names, left alignment and line breaks (#70, #71, #75, #76)
