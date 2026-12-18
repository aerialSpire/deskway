package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"

	"deskway/internal/server"
)

const upgradeUsage = "deskway-server upgrade [-to TAG]"

type upgradeCatalog struct {
	tag, installed, source, directory, failure string
}

var upgradeCatalogs = map[string]upgradeCatalog{
	"en": {
		"Choose a GitHub release tag. Defaults to the latest release.",
		"Installed %s. Restart the Deskway service to use it.\n",
		"This server was built from source. Download and install a released binary to use upgrade.",
		"Run upgrade with permission to write to the executable's directory.",
		"Check the error below, then retry or install the release by hand.",
	},
	"zh-Hans": {
		"指定 GitHub 发布标签。默认使用最新版本。",
		"已安装 %s。重启 Deskway 服务以使用此版本。\n",
		"此服务器是从源码构建的。请下载并安装已发布的程序，再使用 upgrade。",
		"请使用有权写入程序所在目录的账号运行 upgrade。",
		"请检查以下错误后重试，或手动安装发布版本。",
	},
	"zh-Hant": {
		"指定 GitHub 發布標籤。預設使用最新版本。",
		"已安裝 %s。請重新啟動 Deskway 服務以使用此版本。\n",
		"此伺服器由原始碼建置。請下載並安裝已發布的程式，再使用 upgrade。",
		"請使用有權寫入程式所在資料夾的帳號執行 upgrade。",
		"請檢查下列錯誤後重試，或手動安裝發布版本。",
	},
	"ja": {
		"GitHub のリリースタグを指定します。既定は最新のリリースです。",
		"%s をインストールしました。このバージョンを使用するには、Deskway サービスを再起動してください。\n",
		"このサーバーはソースからビルドされています。upgrade を使用するには、リリース版のバイナリをダウンロードしてインストールしてください。",
		"実行ファイルのあるディレクトリに書き込める権限で upgrade を実行してください。",
		"以下のエラーを確認してから再試行するか、リリース版を手動でインストールしてください。",
	},
	"de": {
		"Wählen Sie ein GitHub-Release-Tag. Standardmäßig wird das neueste Release verwendet.",
		"%s installiert. Starten Sie den Deskway-Dienst neu, um die Version zu verwenden.\n",
		"Dieser Server wurde aus dem Quellcode gebaut. Laden Sie eine veröffentlichte Binärdatei herunter und installieren Sie sie, um upgrade zu verwenden.",
		"Führen Sie upgrade mit Schreibberechtigung für das Verzeichnis der ausführbaren Datei aus.",
		"Prüfen Sie den folgenden Fehler und versuchen Sie es dann erneut, oder installieren Sie das Release manuell.",
	},
	"es": {
		"Elige una etiqueta de versión publicada en GitHub. De forma predeterminada se usa la versión más reciente.",
		"Se instaló %s. Reinicia el servicio de Deskway para empezar a usarla.\n",
		"Este servidor se compiló desde el código fuente. Descarga e instala un binario publicado para usar upgrade.",
		"Ejecuta upgrade con permiso de escritura en el directorio del ejecutable.",
		"Revisa el error que aparece a continuación y vuelve a intentarlo, o instala la versión manualmente.",
	},
	"pt-BR": {
		"Escolha uma tag de versão do GitHub. O padrão é a versão mais recente.",
		"Versão %s instalada. Reinicie o serviço do Deskway para usá-la.\n",
		"Este servidor foi compilado a partir do código-fonte. Baixe e instale um binário publicado para usar o upgrade.",
		"Execute o upgrade com permissão de gravação no diretório do executável.",
		"Verifique o erro abaixo e tente novamente ou instale a versão manualmente.",
	},
}

// The catalog for the first locale variable set: Chinese by script or region (Taiwan, Hong Kong
// and Macau write Traditional), any Portuguese in Brazilian, else the same base language.
func upgradeLanguage() string {
	for _, key := range []string{"LC_ALL", "LC_MESSAGES", "LANG"} {
		if locale := os.Getenv(key); locale != "" {
			locale = strings.ReplaceAll(strings.ToLower(locale), "_", "-")
			base, _, _ := strings.Cut(locale, "-")
			base, _, _ = strings.Cut(base, ".")
			switch base {
			case "zh":
				for _, traditional := range []string{"zh-hant", "zh-tw", "zh-hk", "zh-mo"} {
					if strings.HasPrefix(locale, traditional) {
						return "zh-Hant"
					}
				}
				return "zh-Hans"
			case "pt":
				return "pt-BR"
			}
			if _, ok := upgradeCatalogs[base]; ok {
				return base
			}
			break
		}
	}
	return "en"
}

func upgradeCommand(args []string) int {
	msg := upgradeCatalogs[upgradeLanguage()]
	flags := flag.NewFlagSet("upgrade", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	tag := flags.String("to", "", msg.tag)
	err := flags.Parse(args)
	if errors.Is(err, flag.ErrHelp) {
		fmt.Fprintln(os.Stdout, upgradeUsage)
		fmt.Fprintln(os.Stdout, msg.tag)
		return 0
	}
	if err != nil || flags.NArg() != 0 || (flags.NFlag() != 0 && *tag == "") {
		fmt.Fprintln(os.Stderr, upgradeUsage)
		fmt.Fprintln(os.Stderr, msg.tag)
		return 2
	}
	installed, err := server.Upgrade(context.Background(), *tag)
	switch {
	case errors.Is(err, server.ErrUpgradeSourceBuild):
		fmt.Fprintln(os.Stderr, msg.source)
	case errors.Is(err, server.ErrUpgradeDirectory):
		fmt.Fprintln(os.Stderr, msg.directory)
		fmt.Fprintln(os.Stderr, err)
	case err != nil:
		fmt.Fprintln(os.Stderr, msg.failure)
		fmt.Fprintln(os.Stderr, err)
	default:
		fmt.Printf(msg.installed, installed)
		return 0
	}
	return 1
}
