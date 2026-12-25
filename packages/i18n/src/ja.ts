// Japanese words. design-spec 6.11 is the source; keys are grouped by screen (02-01, section 9).
// A pair of strings ([before, after]) surrounds a value the screen renders itself, such as an origin marked translate="no".

type Around = readonly [before: string, after: string];

const num = new Intl.NumberFormat("ja").format;

export const jaPage = {
  common: {
    // A quoted text selection (design-spec 6.2: 「」で囲んだ引用).
    quote: (text: string) => `「${text}」`,
  },
  overlay: {
    menu: {
      addComment: "コメントを追加",
      commentList: "コメント一覧",
      lostComments: "対象が見つからないコメント",
      count: (n: number) => `${num(n)}件`,
      login: "ログイン",
    },
    picking: {
      click: "コメントする場所をクリック",
      tap: "コメントする場所をタップ",
    },
    compose: {
      field: "コメント",
      submit: "コメント",
      cancel: "キャンセル",
    },
    thread: {
      field: "返信",
      reply: "返信",
      resolve: "解決",
      reopen: "未解決に戻す",
      resolved: "解決済み",
      resolvedBy: (name: string, date: string) => `${name}が ${date} に解決`,
      previous: "前へ",
      next: "次へ",
      deleted: "このコメントは削除されました",
      screenshot: "コメントしたときの画面",
    },
    lostTag: "対象が見つからない",
    // The comment list on the page (design-spec 6.13). Its words match the admin's list, kept here as overlay.js
    // carries only the page's dictionary.
    panel: {
      title: "コメント",
      openCount: (n: number) => `未解決 ${num(n)}件`,
      resolvedCount: (n: number) => `解決済み ${num(n)}件`,
      allCount: (open: number, resolved: number) => `未解決 ${num(open)}件、解決済み ${num(resolved)}件`,
      filter: {
        open: "未解決",
        resolved: "解決済み",
        all: "すべて",
      },
      filterGroup: "絞り込み",
      openList: "コメント一覧を新しいタブで開く",
      replies: (n: number) => `返信 ${num(n)}`,
      resolved: "解決済み",
      none: "まだコメントはありません",
      noMatch: "該当するコメントはありません",
    },
    failed: {
      comment: "コメントできませんでした",
      reply: "返信できませんでした",
      change: "変更できませんでした",
      load: "読み込めませんでした",
    },
    offline: "サーバーに接続できません",
    retry: "再試行",
    label: {
      mark: (open: number) => `コメント 未解決${num(open)}件`,
      // When the count is not known (signed out, loading) or cannot be had (offline). design-spec 6.10.
      markPlain: "コメント",
      markOffline: "コメント サーバーに接続できません",
      stopCommenting: "コメントをやめる",
      pin: (name: string) => `${name}のコメント`,
      close: "閉じる",
    },
    announce: {
      commented: "コメントしました",
      replied: "返信しました",
      resolved: "解決しました",
      reopened: "未解決に戻しました",
      commentFailed: "コメントできませんでした",
      replyFailed: "返信できませんでした",
      changeFailed: "変更できませんでした",
    },
  },
};

export const ja = {
  ...jaPage,
  admin: {
    header: {
      comments: "コメント",
      settings: "設定",
      logout: "ログアウト",
      logoutFailed: "ログアウトできませんでした",
    },
    title: {
      comments: "コメント",
      settings: "設定",
      openCount: (n: number) => `未解決 ${num(n)}件`,
      resolvedCount: (n: number) => `解決済み ${num(n)}件`,
      allCount: (open: number, resolved: number) => `未解決 ${num(open)}件、解決済み ${num(resolved)}件`,
    },
    list: {
      replies: (n: number) => `返信 ${num(n)}`,
      lostTag: "対象が見つからない",
    },
    detail: {
      open: "未解決",
      resolved: "解決済み",
      resolvedBy: (name: string, date: string) => `${name}が ${date} に解決`,
      screenshot: "コメントしたときの画面",
      actions: "このコメントの操作",
    },
    filter: {
      open: "未解決",
      resolved: "解決済み",
      all: "すべて",
      allPages: "すべてのページ",
    },
    environment: {
      label: "開く環境",
      none: "開く環境がありません",
    },
    action: {
      resolve: "解決",
      reopen: "未解決に戻す",
      openPage: "ページで開く",
      opensInNewTab: "新しいタブで開く",
      export: "エクスポート",
      copyMarkdown: "Markdown をコピー",
      downloadMarkdown: "Markdown をダウンロード",
      downloadJson: "JSON をダウンロード",
      import: "インポート",
      delete: "削除",
    },
    result: {
      imported: (added: number, updated: number) => `${num(added)}件追加、${num(updated)}件更新しました`,
      copied: "コピーしました",
      unreadableFile: "読み込めないファイルです",
      importFailed: "インポートできませんでした",
      exportFailed: "エクスポートできませんでした",
      deleteFailed: "削除できませんでした",
      copyFailed: "コピーできませんでした",
      changeFailed: "変更できませんでした",
    },
    empty: {
      none: "まだコメントはありません",
      noMatch: "該当するコメントはありません",
      loadFailed: "読み込めませんでした",
      retry: "再試行",
    },
    announce: {
      deleted: "削除しました",
    },
    deleteConfirm: {
      title: "このコメントと返信を削除しますか？",
      body: "削除すると元に戻せません。",
      cancel: "キャンセル",
      confirm: "削除",
    },
    settings: {
      projectName: "プロジェクト名",
      siteUrls: "サイトの URL",
      inviteLinks: "招待リンク",
      memberLink: "メンバー用",
      guestLink: "ゲスト用",
      members: "メンバー",
      role: { owner: "オーナー", member: "メンバー", guest: "ゲスト" },
      save: "保存",
      add: "追加",
      remove: "削除",
      copy: "コピー",
      reissue: "再発行",
      cancel: "キャンセル",
      removeMember: {
        title: (name: string) => `${name}さんをプロジェクトから削除しますか？`,
        body: (name: string) => `${name}さんはログインできなくなります。書いたコメントは残ります。`,
      },
      removeSiteUrl: {
        title: ["", " を削除しますか？"] as Around,
        body: "このサイトでは wild-thread が表示されなくなります。",
      },
      reissueLink: {
        title: (kind: "member" | "guest") =>
          `${kind === "member" ? "メンバー用" : "ゲスト用"}の招待リンクを再発行しますか？`,
        body: "今のリンクは使えなくなります。",
      },
      noSiteUrls: "サイトの URL がありません",
      badUrl: "URL の形が正しくありません",
      duplicateUrl: "すでに登録されています",
      projectNameRequired: "プロジェクト名を入れてください",
      saveFailed: "保存できませんでした",
      copied: "コピーしました",
      copyFailed: "コピーできませんでした",
      saved: "保存しました",
      newUrl: "追加するサイトの URL",
    },
  },
  auth: {
    login: {
      title: "ログイン",
      email: "メールアドレス",
      password: "パスワード",
      submit: "ログイン",
      invalid: "メールアドレスかパスワードが違います",
      accountRemoved: "このアカウントは使えません",
      rateLimited: "しばらく待ってからやり直してください",
      unreachable: "サーバーに接続できません",
      returnNote: ["ログインすると ", " に戻ります"] as Around,
      returnToExtension: "ログインすると拡張機能に戻ります",
      returnTitle: "元のページに戻りますか",
      back: "戻る",
    },
    join: {
      title: (project: string) => `「${project}」のレビューに招待されています`,
      asMember: "メンバーとして参加します",
      asGuest: "ゲストとして参加します",
      name: "名前",
      email: "メールアドレス",
      password: "パスワード",
      submit: "アカウントを作成して参加",
      invalidInvite: "この招待リンクは使えません",
      emailTaken: "このメールアドレスはすでに使われています",
      passwordShort: "パスワードは8文字以上にしてください",
      emailInvalid: "メールアドレスの形が正しくありません",
      rateLimited: "しばらく待ってからやり直してください",
      nameRequired: "名前を入れてください",
    },
    setup: {
      // The product name goes between the parts, marked translate="no" (design-spec 6.10).
      title: ["", " をはじめる"] as Around,
      projectName: "プロジェクト名",
      name: "名前",
      email: "メールアドレス",
      password: "パスワード",
      submit: "はじめる",
    },
  },
  popup: {
    serverUrl: "サーバーの URL",
    save: "保存",
    checking: "確認中",
    connected: "接続中",
    offline: "サーバーに接続できません",
    badUrl: "URL の形が正しくありません",
  },
  transfer: {
    // Item names of the Markdown export (02-01, section 5).
    markdown: {
      id: "ID",
      status: "状態",
      location: "場所",
      element: (selector: string) => `要素 ${selector}`,
      text: (quote: string) => `テキスト「${quote}」`,
      open: "未解決",
      resolved: "解決済み",
      comment: (name: string, time: string) => `${name}（${time}）`,
    },
  },
};

export type Dictionary = typeof ja;
/** The words of the screens on a page only: overlay.js carries these and not the admin's (02-01, section 7). */
export type PageDictionary = typeof jaPage;
