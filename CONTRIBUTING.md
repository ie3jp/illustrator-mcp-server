# Contributing

[日本語は下にあります](#コントリビューションについて)

Thank you for helping improve Illustrator MCP Server. Bug reports, fixes and ideas are all welcome.

This project is maintained by a very small team, and most changes have to be checked by hand in a real copy of Illustrator before they are merged. The guidelines below help us give each contribution a proper review.

## Bug fixes

Small fixes can go straight to a pull request. If you would rather just report the problem, [open an issue](https://github.com/ie3jp/illustrator-mcp-server/issues) with the steps to reproduce it, your OS and your Illustrator version.

For security problems, please follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

## New features: open an issue first

Before writing code for a new tool, a new option or a change in default behavior, please open an issue that describes:

- what you want to do in Illustrator, and why the current tools are not enough
- roughly how you would like it to work

We will agree on the direction there before you start. Every tool we add has to be maintained and re-tested with each release, so we sometimes decline useful ideas. We would rather tell you that before you have spent time on the code.

## Pull requests

- **Please keep up to 3 pull requests open at a time.** If you have more ready, open the next one when an earlier one is merged or closed. If we receive more than that, the later ones may wait.
- Keep each pull request to one fix or one feature.
- Run `npm run build` and `npm test`. See [Testing](README.md#testing) for the tests that need Illustrator.
- In the description, tell us what you checked in Illustrator (with the version and OS) and what you could not check. It is fine if you could not test everything.

Reviews can take a while. Thank you for your patience.

---

# コントリビューションについて

Illustrator MCP Server の改善にご協力いただき、ありがとうございます。不具合の報告、修正、アイデアのいずれも歓迎します。

このプロジェクトはごく少人数で運営していて、ほとんどの変更は、取り込む前に Illustrator の実機で確かめる必要があります。一つひとつをきちんと確認できるように、次の点にご協力ください。

## 不具合の修正

小さな修正は、そのままプルリクエストを送ってください。報告だけでも助かります。その場合は、再現手順、OS、Illustrator のバージョンを添えて [Issue](https://github.com/ie3jp/illustrator-mcp-server/issues) を立ててください。

セキュリティの問題は、公開の Issue ではなく [SECURITY.md](SECURITY.md) の手順でお知らせください。

## 新機能は、先に Issue で相談してください

新しいツールやオプションの追加、既定の動作の変更は、コードを書く前に Issue を立てて、次のことを教えてください。

- Illustrator で何をしたいのか、今のツールでは何が足りないのか
- どのように動いてほしいか（大まかで構いません）

方向性をそこで決めてから、実装に進んでください。追加したツールはリリースのたびに保守と動作確認が必要になるため、便利な提案でもお断りすることがあります。コードに時間をかけていただく前に、それをお伝えしたいと考えています。

## プルリクエスト

- **同時に出すプルリクエストは 3 件まででお願いします。** ほかにも用意がある場合は、先の分が取り込まれるか閉じられてから、次を出してください。3 件を超えた分は、確認をお待ちいただくことがあります。
- 1 件のプルリクエストには、修正や機能を 1 つだけ入れてください。
- `npm run build` と `npm test` を実行してください。Illustrator が必要なテストは [README のテストの項](README.ja.md#テスト)にあります。
- 説明欄に、Illustrator で確かめたこと（バージョンと OS も）と、確かめられなかったことを書いてください。すべてを確かめられていなくても構いません。

確認には時間がかかることがあります。お待ちいただけると助かります。
