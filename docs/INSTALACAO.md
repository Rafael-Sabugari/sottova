# Instalação

## macOS (13 ou mais novo)

1. Instale o `uv`: `curl -LsSf https://astral.sh/uv/install.sh | sh`
2. Abra o `.dmg` gerado pelo CI (ou por `npx tauri build`) e arraste o MeetPilot para Aplicativos.
   Sem assinatura, no primeiro uso: botão direito no app → Abrir.
3. Crie `~/Documents/Sottova/chaves.env` a partir de `chaves.env.exemplo`.
4. Na primeira reunião, o macOS pede duas permissões:
   - **Gravação de Tela e Áudio do Sistema**: é por onde o ScreenCaptureKit entrega o áudio da
     chamada. A tela não é gravada.
   - **Microfone**.
   Se negar sem querer: Ajustes do Sistema → Privacidade e Segurança.
5. A primeira abertura demora um pouco: o `uv` monta o ambiente Python do servidor.

## Windows (10 versão 2004 ou mais novo)

1. Instale o `uv`: `powershell -c "irm https://astral.sh/uv/install.ps1 | iex"`
2. Rode o instalador `.exe` gerado pelo CI.
3. Crie `Documentos\Sottova\chaves.env`.
4. O áudio da chamada é capturado do dispositivo de saída padrão. Use a mesma saída em que a chamada
   está tocando.

## Conferir se está tudo certo

Abra a janela principal → Configuração. Lá aparece se as chaves foram lidas, quais modelos estão em
uso e se a busca por significado está ligada. Na tela Nova reunião, inicie uma reunião de teste: o
overlay mostra "● Ouvindo" quando o áudio está chegando e "○ Sem áudio" quando a captura falhou.
