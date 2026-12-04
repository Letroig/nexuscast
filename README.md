# NexusCast — Compartilhamento de Tela & Voz estilo Discord

Programa completo para compartilhar tela (até 4K / 60 FPS) com áudio do sistema, chat de voz P2P WebRTC e chat de texto com seus amigos — cada um na sua própria rede — com **App Windows (.exe)**, **App Instalável para Celular/Navegador (PWA)** e **atualização automática para todos os dispositivos**.

---

## Recursos Principais

- **Transmissão de Tela de Alta Qualidade (WebRTC P2P):**
  - Escolha entre **720p, 1080p, 1440p ou 4K** e **15 / 30 / 60 FPS**
  - Modo **Jogos/Vídeo (fluidez)** ou **Texto/Código (nitidez)**
  - **Áudio Estéreo do Sistema (Loopback Windows)** no App Desktop (Opus 128kbps estéreo)
  - Suporte a **várias telas simultâneas** na mesma sala com destaque (Spotlight), Picture-in-Picture e Tela Cheia
  - Diagnóstico ao vivo de Ping (ms), Resolução real, FPS, Bitrate e Rota (`P2P Direto` / `Relay TURN`)
- **Voz estilo Discord:**
  - Anel verde animado ao falar (Voice Activity Detection)
  - Controle de volume individual de cada amigo de **0% até 200%**
  - Botão de **Mutar** e **Ficar Surdo** + **Push-to-Talk** configurável + atalhos globais no Windows (`Ctrl+Shift+M` e `Ctrl+Shift+D`)
  - Supressão de ruído, cancelamento de eco e efeitos sonoros estilo Discord
- **Chat da Sala:**
  - Envio de texto, links clicáveis, **imagens (arrastar, enviar ou colar print com `Ctrl+V`)**, reações com emojis e reações flutuantes na tela ao vivo!
- **Atualização Automática em Todos os Dispositivos:**
  - O **App Windows (.exe)** e o **App Celular (PWA)** carregam a interface direto do seu servidor na nuvem e escutam mudanças de versão em tempo real via Socket.IO.
  - Sempre que você pedir uma melhoria aqui, rodamos `npm run publish:update`, o servidor na nuvem atualiza e **todos os seus amigos recebem automaticamente o aviso de atualização instantânea (1 clique, sem baixar nada de novo)**!

---

## Como Testar Agora no Seu PC

1. Dê duplo clique em **`D:\NexusCast\iniciar-nexuscast.bat`** (ou rode `npm start` e depois `npm --prefix desktop start`).
2. O servidor sobe em **`http://localhost:3001`** e o **App Windows** abre automaticamente.
3. Você também pode abrir `http://localhost:3001` no navegador (ou em duas abas) para testar chamadas e compartilhamento de tela!

---

## Como Colocar Online 24h (Grátis) para Amigos em Redes Diferentes

1. Crie um repositório no **GitHub** e envie esta pasta `D:\NexusCast`:
   ```bash
   cd D:\NexusCast
   git init
   git add .
   git commit -m "NexusCast v1.0.0"
   git branch -M main
   git remote add origin https://github.com/SEU_USUARIO/nexuscast.git
   git push -u origin main
   ```
2. Acesse **[render.com](https://render.com)** (ou **[railway.app](https://railway.app)**), clique em **New → Blueprint** (ou **Web Service**) e selecione o repositório `nexuscast`.
   - O arquivo `render.yaml` já configura tudo automaticamente!
3. Você receberá um link HTTPS fixo, por exemplo: `https://nexuscast-xxxx.onrender.com`.
4. **(Recomendado para CGNAT no Brasil — Vivo/Claro/4G):**
   - Crie uma conta grátis no **[metered.ca](https://www.metered.ca/tools/openrelay/)** (50 GB/mês grátis) e adicione no painel do Render as variáveis de ambiente:
     - `METERED_APP_NAME`
     - `METERED_API_KEY`
   - Assim, mesmo amigos em redes 4G/5G ou CGNAT restritivo sempre conectam sem tela preta!

---

## Como Gerar o Instalador Windows (`.exe`) para Enviar aos Amigos

Depois de colocar online na nuvem com seu link HTTPS:

```bash
node scripts/set-cloud-url.mjs https://SEU-LINK.onrender.com
npm run desktop:build
```

O instalador pronto **`NexusCast-Setup-1.0.0.exe`** será criado em **`D:\NexusCast\desktop\dist\`**.
- No **PC**: seus amigos instalam o `.exe` **uma única vez**.
- No **Celular (Android / iOS)**: seus amigos abrem o link `https://SEU-LINK.onrender.com` e tocam em **Instalar App** (Adicionar à Tela Inicial).

---

## Como Funciona a Atualização Automática

Sempre que você me pedir para adicionar algo ou melhorar o NexusCast:
1. Eu altero o código aqui em `D:\NexusCast`.
2. Eu executo:
   ```bash
   node scripts/publish-update.mjs --notes "Descrição da novidade"
   ```
3. O script incrementa `version.json`, recompila a interface e envia ao GitHub.
4. O Render atualiza automaticamente e **o programa no PC e o app no celular de cada amigo atualizam sozinhos**!
