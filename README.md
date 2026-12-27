# Etiquetas L12

Editor web de etiquetas para a impressora térmica Orico L12, no lugar do app LuckJingle. Sem conta, sem servidor remoto e funciona offline.

Validado em uma L12 com firmware V1.8.23 e etiquetas de 14 × 30 mm.

**Abrir o editor:** <https://lucasmdel.github.io/etiquetas-l12/>

## Rodar no computador

Requer [Node.js](https://nodejs.org) 20 ou mais novo. Não há dependências para instalar.

```
npm start
```

Abra <http://localhost:8012>:

- **Chrome e Edge:** funciona direto.
- **Brave:** ative `brave://flags/#brave-web-bluetooth-api` e reinicie o navegador.

- **Android:** use o Chrome ou o Brave (com a opção acima), com a permissão "Dispositivos por perto". A impressora aceita um aparelho por vez: desconecte-a do computador antes.

Firefox e Safari não têm Web Bluetooth: dá para editar, mas não imprimir.

Depois da primeira visita, o editor abre mesmo sem internet e sem o `npm start`. Para usar como aplicativo, escolha **Instalar** na barra de endereço.

## Usar

1. Digite o texto.
2. Clique em **Imprimir** (ou Ctrl+Enter) e escolha a impressora (`MPL12_…`). Feche o LuckJingle no celular antes.

A prévia usa a resolução da tela. Marque **Ver pontos reais** para conferir exatamente o que a impressora queima (203 dpi).

Para várias iguais, defina **Cópias** antes de imprimir (até 200). **Parar** interrompe depois da etiqueta atual. Se alguma cópia desalinhar, mude o **Ritmo no editor** para **Seguro** em **Calibração**.

Ao trocar o rolo, use **Alinhar papel**. Se a impressão sair deslocada, ajuste em **Calibração**; os valores valem para o editor.

**Lote por CSV:** a primeira linha tem os nomes das colunas. Use `{{nome}}` em textos, QR codes e códigos de barras. Aceita vírgula, ponto e vírgula ou tabulação.

Os modelos prontos (`src/templates.js`) vêm com o site e aparecem em qualquer dispositivo. Ao salvar, você cria a sua cópia.

Seus modelos, rascunho e calibração ficam só neste navegador e valem para um endereço: o site publicado e o localhost não compartilham dados. Leve os modelos de um para outro com a exportação em JSON.

## Testes

```
npm test
```

Cobrem conversão de imagem, comandos, envio (com impressora simulada), códigos, CSV, modelos e edição.

## Estrutura

| Parte | Arquivos em `src/` |
|---|---|
| Protocolo e Bluetooth | `protocol.js`, `bluetooth.js`, `printing.js`, `calibration.js` |
| Imagem | `bitmap.js`, `render.js`, `text-layout.js`, `codes.js` |
| Documento | `document.js`, `templates.js`, `store.js`, `geometry.js`, `csv.js`, `storage.js` |
| Editor | `main.js`, `stage.js`, `inspector.js`, `theme.js` |
| Calibração (`teste.html`) | `calibration-page.js`, `patterns.js`, `diagnostics.js` |

Ao criar um arquivo em `src/`, inclua-o na lista de `sw.js` (há um teste que confere).

## Créditos

- Protocolo: [thermal-pocket-printer-basic](https://github.com/ChiaraCannolee/thermal-pocket-printer-basic), [fichero-printer](https://github.com/0xMH/fichero-printer), [lidl-dp-l13-label-printer-app](https://github.com/kubonm/lidl-dp-l13-label-printer-app) e [opentlp](https://github.com/opentlp/opentlp)
- [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) (MIT) ícones [Lucide](https://lucide.dev) (ISC) e fontes Roboto, Roboto Condensed, Montserrat, Poppins, Oswald e Bebas Neue (SIL OFL 1.1)
