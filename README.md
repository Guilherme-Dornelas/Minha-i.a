# Neno

Assistente pessoal local Neno, com Ollama, Llama 3.2 3B, embeddings locais, SQLite e interface em React/TypeScript. O terminal Python e a interface Streamlit anteriores continuam disponíveis.

**Identidade do produto:** o assistente se apresenta como **Neno**. Por compatibilidade, o pacote Python `guilherme_ai`, as variáveis `GUILHERME_AI_*` e o alias de modelo Ollama `guilherme-ai` mantêm seus identificadores técnicos atuais; eles não são o nome exibido ao usuário.

## Requisitos

- Windows 11, Node.js 20 ou superior e Python 3.10 ou superior.
- Ollama instalado e em execução.
- Modelo de conversa `guilherme-ai` (Llama 3.2 3B) e modelo de embeddings `nomic-embed-text`.

Confira os modelos com `ollama list`. A aplicação não baixa modelos automaticamente.

## Iniciar a nova interface

No Git Bash, na pasta do projeto:

```bash
py -m venv .venv
source .venv/Scripts/activate
python -m pip install -r requirements.txt
npm install
cp .env.example .env
npm run dev
```

Abra `http://127.0.0.1:5173`. O Ollama precisa continuar ativo em `http://127.0.0.1:11434`. O backend Node fica em `127.0.0.1:8000`; ele delega persistência, RAG e ferramentas ao Python existente. Os dois servidores de desenvolvimento são encerrados com `Ctrl+C`.

Se você usa `llama3.2:3b` sem o alias `guilherme-ai`, ajuste `GUILHERME_AI_MODEL=llama3.2:3b` no `.env`. Nunca coloque credenciais no `.env.example`.

Para produção local:

```bash
npm run build
npm start
```

Abra `http://127.0.0.1:8000`. Também é possível iniciar os servidores de desenvolvimento pelo `run-modern.bat` no Windows.

## Recursos já disponíveis na nova interface

- Conversas com histórico separado e respostas em streaming.
- Migração não destrutiva do histórico antigo para a conversa anterior.
- Busca opcional na biblioteca, com fontes e similaridade exibidas.
- Pesquisa web por roteador de provedores: Tavily, You.com, Serply, Firecrawl e DuckDuckGo, com precedência configurável, fallback e diagnóstico do provedor efetivamente usado.
- Modo Deep Research no compositor, com plano, consultas, leitura de páginas, timeline persistida, síntese local e relatório com fontes rastreáveis.
- Abertura de respostas da IA em um painel de leitura Markdown ao lado do chat, com várias abas independentes e fechamento individual.
- Integração Gmail opcional: pesquisar/listar e ler mensagens, preparar rascunhos e enviar somente após prévia e confirmação explícita.
- Provedor de conversa selecionável: Ollama local (padrão) ou Gemini Developer API via `@google/genai`; Gemini usa streaming SSE e só é iniciado quando selecionado.
- Cada resposta registra e exibe o provedor realmente utilizado, inclusive ao reabrir o histórico; respostas antigas sem metadado aparecem como provedor não registrado.
- Importação e indexação local de TXT e PDF até 20 MB; OCR opcional para PDFs digitalizados.
- Gerenciamento de memórias e notas.
- Calculadora aritmética segura e consulta da data/hora locais.
- Resumo de CSV/XLSX (até 20 MB, 100 mil linhas por aba), com dados ausentes, duplicidades e estatísticas numéricas.
- Criação de XLSX com várias abas e gráficos automáticos quando há categorias e valores numéricos; validação, fórmulas limitadas e sem sobrescrever arquivos existentes.
- Análise estática local de projetos: inventaria manifestos e extensões e verifica sintaxe Python sem executar código ou enviá-lo ao modelo.
- Tema escuro/claro, layout responsivo e indicador de conexão/modelos. Os módulos de voz e HUD são carregados sob demanda.
- HUD Jarvis com ativação pelo chat (Neno, abrir HUD), tecla Ctrl + Shift + H, estados visuais e atalho para conversa por voz.
- Módulo independente de conversa por voz, com captura e transcrição Vosk locais, síntese neural Piper Cadu quando configurada, fallback pyttsx3 e visualizador ligado ao áudio real no navegador.
- Banco SQLite compartilhado com o aplicativo Python.

## Modo Agente e controles locais

- O modo Agente pode ser selecionado no compositor sem substituir o Chat.
- Execuções são limitadas por etapas, duração e chamadas de ferramentas.
- Ollama pode ser escolhido por modelo com `GUILHERME_AI_AGENT_MODEL`.
- Autonomia ampliada, envio automático de Gmail, memória automática e scheduler ficam desativados por padrão.
- Ferramentas sensíveis exigem confirmação e operações de filesystem/processo usam sandbox e allowlist.
- Sessões, etapas, auditoria, tarefas, agendas, skills, memória e políticas são persistidas no SQLite existente.
- `/api/agents/run` inicia uma execução segura; `/api/agents/:id/cancel` registra o cancelamento.
- MCP externo continua separado e desativado até allowlist e permissões explícitas.

A interface e a API são vinculadas ao loopback (`127.0.0.1`) e não foram feitas para exposição em rede pública. Com Ollama, documentos e dados permanecem locais. Quando a pesquisa web é acionada, a consulta é enviada ao SearXNG configurado e aos mecanismos habilitados nessa instância; os trechos retornados são enviados ao provedor de conversa selecionado. A aplicação não executa código contido em documentos. O conteúdo da biblioteca, memórias, histórico e e-mails Gmail só são encaminhados ao Gemini depois de autorização explícita no compositor. Com Ollama, operações Gmail enviam o conteúdo necessário somente ao modelo local. Corpos de e-mail não são persistidos diretamente; a resposta gerada pode conter trechos e, como as demais respostas, fica no histórico da conversa.

## Execução leve

- Mantém o modelo Llama 3.2 3B já instalado pelo usuário; nenhum modelo maior é baixado.
- Usa contexto de 4.096 tokens e solicita retenção do modelo de conversa por dois minutos.
- Limita o histórico enviado ao modelo a seis mensagens e 1.600 caracteres no total por padrão; ajuste `GUILHERME_AI_MAX_HISTORY_CHARS` se necessário.
- Embeddings são solicitados apenas quando há documentos indexados e usam retenção curta (`30s`).
- A recuperação RAG percorre o cursor SQLite sem `fetchall()`, calcula similaridade por linha e mantém os trechos relevantes para ordenação; consultas e abertura de páginas web relacionadas usam concorrência limitada.
- No chat comum, a resposta e o diagnóstico de sucesso são gravados juntos. Uma resposta concluída usa dois processos curtos para preparar o contexto e persistir o resultado.
- O comportamento final de RAM e velocidade depende da configuração do Ollama e do hardware.

## Limites e integrações pendentes

- Análises de projeto oferecem inventário, recomendações heurísticas e verificação de sintaxe Python; não são revisão completa de código.
- Pesquisa na internet usa um roteador real. Configure `TAVILY_API_KEY`, `YOUDOTCOM_API_KEY`, `SERPLY_API_KEY` ou `FIRECRAWL_API_KEY`; todas são opcionais. You.com pode iniciar sem chave com limites por IP e DuckDuckGo é o fallback final. `NENO_SEARCH_PROVIDERS` altera a precedência automaticamente. Firecrawl pode apontar para uma instância própria com `FIRECRAWL_API_URL`. `SEARXNG_URL` permanece apenas como compatibilidade legada de testes/consumidores; não é mais uma dependência obrigatória. A consulta combinada remove URLs privadas ou duplicadas e registra o provedor efetivo e eventuais fallbacks. O serviço paga nunca é exigido.
- Para ativar o Gmail, copie as variáveis Gmail do `.env.example` para `.env`, configure um cliente OAuth do tipo aplicativo para computador/web local no Google Cloud e cadastre `http://127.0.0.1:8000/api/gmail/oauth/callback` como URI de redirecionamento. Preencha `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` e `GMAIL_ALLOWED_EMAIL` (a conta autorizada); gere `GMAIL_TOKEN_ENCRYPTION_KEY` com `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"`. Reinicie `npm run dev` e conecte a conta na página Gmail. A conta autorizada é comparada com a lista permitida e os tokens são protegidos com AES-256-GCM no SQLite local. O consentimento pede apenas `gmail.readonly` e `gmail.send`; pesquisar, listar, ler e compor não envia mensagens. Um envio só ocorre ao revisar a prévia e clicar em “Confirmar e enviar agora”. A autorização OAuth e o envio real dependem da configuração local e não são testados pela suíte automatizada.
- Para usar o Gemini, configure `GEMINI_API_KEY` e `GUILHERME_AI_GEMINI_MODEL` somente no `.env` local do backend. A chave não é enviada ao frontend nem ao worker Python. Selecione “Gemini — Nuvem” no compositor: a pergunta será processada pela API Gemini. Histórico, memórias, biblioteca e conteúdo Gmail não são enviados sem marcar a autorização explícita daquela mensagem; a autorização é limpa após o envio. Ollama continua como padrão. O uso real da API pode consumir cota e não é exercitado nos testes automatizados.
- Para habilitar a conversa por voz, instale `requirements-voice.txt` e coloque o modelo Vosk `vosk-model-small-pt-0.3` em `models/vosk-model-small-pt-0.3`. Para a voz neural do Neno, instale também `requirements-piper.txt` e baixe `pt_BR-cadu-medium` conforme a [configuração de voz local](docs/VOZ_LOCAL.md). O perfil usa Piper quando runtime e modelo estão instalados e recorre às vozes do sistema via `pyttsx3` caso contrário. Captura, transcrição e síntese são locais. A resposta usa o provedor selecionado no chat: Ollama fica local e Gemini envia a pergunta à nuvem, sem histórico privado, biblioteca, memórias ou anexos pendentes. Cada captura dura até 7 segundos.
- O runtime Piper é distribuído sob GPL-3.0-or-later. O projeto não inclui pesos de voz no Git; o arquivo Cadu é baixado localmente, e a licença/proveniência do modelo deve ser mantida conforme o [guia de licenciamento do Piper](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/LICENSING.md).
- OCR não é executado automaticamente. Para usá-lo, instale `requirements-ocr.txt`, instale o Tesseract OCR com os idiomas português e inglês e marque a opção na biblioteca; o processamento continua local e é limitado a 100 páginas por PDF.

### Configurar a voz local do Neno

Com o ambiente virtual ativado no Git Bash, instale os componentes opcionais e baixe o modelo brasileiro:

```bash
python -m pip install -r requirements-voice.txt -r requirements-piper.txt
mkdir -p models/voices
python -m piper_tts.download_voices pt_BR-cadu-medium --download-dir models/voices
```

O modelo tem cerca de 63 MB. Os arquivos ficam em `models/voices/`, que é ignorada pelo Git. O perfil usa uma voz brasileira masculina pré-gravada; o vídeo de referência orientou apenas características gerais como clareza, calma e registro médio-grave. Não há clonagem nem extração de voz do vídeo. Veja a [comparação dos mecanismos e o teste em CPU](docs/VOZ_LOCAL.md).

## Terminal e interface antiga

- Terminal Python: `python app.py` ou `./run.bat`.
- Interface Streamlit anterior: `python -m streamlit run web_app.py --server.address 127.0.0.1` ou `./run-web.bat` (endereço `http://127.0.0.1:8501`).

Comandos do terminal: `/ajuda`, `/indexar`, `/reindexar`, `/documentos`, `/remover ID`, `/lembrar texto`, `/memorias`, `/esquecer ID`, `/limpar`, `/calc expressão`, `/hora`, `/pesquisar consulta`, `/ferramentas`, `/resumir assunto`, `/nota texto`, `/notas`, `/apagar-nota ID` e `/voz`.

## Dados e backup

O SQLite existente (`memory.db`) e a pasta `biblioteca` são preservados localmente. O banco não é versionado; a nova interface cria tabelas próprias sem apagar as tabelas antigas. Um backup pré-modernização foi criado em `backups/pre-modernization-20261117-2251/`.

## Agentes, pesquisa e automação

A página **Habilidades & Ferramentas** concentra o controle das skills, equipe multiagente, tarefas, agendamentos, Browser Engine e ferramentas MCP.

- O Browser Engine lê HTML, texto e PDFs com limites de tamanho/páginas, validação de URL, DNS público, bloqueio de IPs privados e cache SQLite local de seis horas. Firecrawl é apenas fallback opcional: configure `FIRECRAWL_API_KEY`; sem a chave, a leitura direta continua disponível.
- A skill interna **estudo-teologico** é criada na primeira abertura da lista de skills e permanece desativada até ativação explícita. O estudo é executado pelo modelo Ollama local e não consulta fontes externas por conta própria.
- A equipe multiagente executa até três perspectivas sequencialmente no mesmo modelo local. A avaliação exibida é heurística e não equivale a verificação factual independente.
- Agendamentos por intervalo são automáticos somente quando `AGENT_AUTONOMY_ENABLED=true` no ambiente **e** as políticas “Autonomia do agente” e “Agendador” estiverem habilitadas na interface. Tarefas e agendas começam pausadas. O ciclo automático respeita a parada de emergência, limites de execução e ferramentas locais de leitura. Expressões cron continuam disponíveis para execução manual, mas o polling automático nesta versão é restrito a intervalos.
- A execução de uma ferramenta MCP exige confirmação explícita por chamada e validação básica do esquema de entrada. Conecte somente servidores MCP confiáveis; ferramentas externas podem ter efeitos próprios.
- A timeline da Deep Research é persistida no SQLite e transmitida por SSE. O cancelamento interrompe o processo worker ativo.

A automação permanece desligada por padrão. Não habilite autonomia nem agendamentos até revisar as permissões e instruções das tarefas cadastradas.

## Arquitetura e referências

A aplicação mantém React/TypeScript, API Express, workers Python curtos, SQLite, Ollama e SearXNG. Veja [a arquitetura e seus limites operacionais](docs/ARQUITETURA_NENO.md), [as referências open source usadas](docs/REFERENCIAS_OPEN_SOURCE_IA.md), o [inventário técnico](docs/INVENTARIO_TECNICO.md) e o [plano de evolução inspirado em OpenJarvis e OpenUltron](docs/ROADMAP_OPENJARVIS_OPENULTRON.md). A pesquisa comparativa incluiu OpenJarvis, Open WebUI, Perplexica, LibreChat e AnythingLLM; as referências descrevem quais padrões foram aproveitados.

## Testes

```bash
python -m unittest discover -s tests -v
npm test
npm run build
```

Os testes unitários não exigem Ollama nem SearXNG; a conversa real precisa dos modelos instalados, e a pesquisa integrada requer o SearXNG ativo com JSON habilitado.
