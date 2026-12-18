# Plano de evolução do Neno inspirado em OpenJarvis e OpenUltron

Este documento separa o que o Neno já possui do que vale incorporar. A ideia é aproveitar padrões de arquitetura e experiência dos projetos de referência, sem copiar código e sem transformar o Neno em uma instalação pesada.

## O que já existe no Neno

- **Execução local:** Ollama como padrão, contexto configurável e retenção curta do modelo.
- **Provedor alternativo:** Gemini Developer API opcional, com autorização explícita para enviar contexto privado.
- **Pesquisa web:** SearXNG local, consultas relacionadas em paralelo, deduplicação de URLs, leitura seletiva de páginas e links de fontes.
- **Biblioteca RAG:** indexação TXT/PDF, embeddings locais e persistência SQLite.
- **Agente funcional:** loop de decisão, ferramentas com schemas, limites de etapas/tempo, proteção contra repetição, cancelamento e registro de sessões.
- **Ações locais controladas:** leitura, prévia de escrita, exclusão para lixeira lógica e execução de comandos allowlistados, com sandbox e confirmações.
- **Voz local básica:** captura/transcrição Vosk e síntese Piper, com fallback do sistema. A interface é carregada sob demanda.
- **Integrações:** Gmail com prévia e confirmação de envio; análise e criação de planilhas.
- **Fundação para evolução:** tabelas SQLite para tarefas, agendas, skills, permissões, auditoria, memória do agente e agentes múltiplos; servidor MCP local e cliente MCP separado.

Essas estruturas não significam que todas as capacidades estejam prontas. Em especial, o agendador continua desativado por padrão e a execução de tarefas recorrentes ainda precisa de um ciclo de serviço confiável.

## Lista de funcionalidades a incorporar

### 1. HUD Jarvis — primeira entrega

**Implementado nesta branch**

- Interface sobreposta em tela, com estética de central de comando.
- Núcleo visual animado, anéis, estado de prontidão, processamento e captura de voz.
- Cartões com provedor, modelo, estado de conexão, horário e estado do canal de voz.
- Abertura pelo chat com comandos locais: Neno, abrir HUD; abrir HUD; ou ativar HUD.
- Fechamento pelo botão ou tecla Esc; atalho global Ctrl + Shift + H.
- Acesso direto ao módulo existente de conversa por voz.
- Componente React carregado sob demanda e CSS isolado, sem nova dependência.

**Limites desta primeira versão:** a HUD é uma camada visual. Ela não mantém escuta contínua, não faz reconhecimento de identidade vocal e não controla mouse/teclado. As animações representam o estado da aplicação, não uma leitura biométrica ou medição de áudio ao vivo.

### 2. Pesquisa profunda (Deep Research)

- Criar um planejador que converta uma pergunta ampla em subperguntas verificáveis.
- Executar pesquisas paralelas com limite de concorrência e orçamento de tempo.
- Abrir e extrair fontes relevantes, comparar evidências e identificar divergências.
- Fazer uma segunda rodada de pesquisa quando existirem lacunas importantes.
- Produzir relatório estruturado com citações, URLs, datas e distinção entre fato e inferência.
- Persistir cada etapa e permitir retomar uma pesquisa interrompida.

### 3. Linha do tempo e observabilidade do agente

- Mostrar cada decisão, ferramenta, entrada resumida, resultado e duração.
- Transmitir eventos durante a execução, em vez de exibir etapas apenas ao final.
- Adicionar visualização de traces e diagnóstico de loops, falhas e timeouts.
- Permitir pausa, retomada e cancelamento real da execução.
- Manter logs locais e remover segredos de entradas e saídas.

### 4. Sistema de Skills e ferramentas extensíveis

- Definir um manifesto por skill com nome, versão, descrição, ponto de entrada e permissões solicitadas.
- Instalar, habilitar, desabilitar, atualizar e remover skills locais.
- Mostrar permissões antes da instalação e separar leitura, escrita, rede e execução.
- Permitir skills para pesquisa, estudos teológicos, planilhas, Gmail e análise de código.
- Integrar servidores MCP externos somente por allowlist, com permissões e confirmação individual.

### 5. Memória avançada

- Separar memória de perfil, preferências, episódios e conhecimento documental.
- Registrar origem, confiança, data de criação, validade e última utilização.
- Recuperar memórias por relevância sem despejar todo o banco no contexto.
- Permitir revisão, correção, expiração e exclusão pelo usuário.
- Deixar gravação automática desativada até existir consentimento claro e controles de privacidade.

### 6. Roteador de modelos

- Manter Ollama como primeira opção e permitir seleção por tarefa.
- Escolher modelos menores para tarefas simples e modelos melhores apenas quando necessário.
- Incorporar OpenRouter como provedor opcional, além dos provedores já existentes.
- Definir fallback para Ollama quando o provedor externo falhar.
- Mostrar custo estimado, latência e destino dos dados antes de usar nuvem.
- Impedir envio de biblioteca, memórias ou e-mails à nuvem sem autorização por mensagem.

### 7. Agendador confiável

- Transformar as estruturas de tarefas e agendas existentes em um serviço executável.
- Suportar intervalos e expressões cron, fuso America/Sao_Paulo e limites de repetição.
- Exibir próximas execuções, histórico e falhas.
- Exigir ativação explícita, políticas por tarefa e botão global de parada.
- Começar com tarefas somente de leitura; ações de escrita, envio ou exclusão permanecem sujeitas a confirmação.

### 8. Assistente de voz sempre disponível

- Adicionar detecção de palavra de ativação offline.
- Usar VAD para identificar início e fim de fala e evitar gravações fixas de sete segundos.
- Manter Vosk/Piper como caminho local e opcional.
- Adicionar identificação de locutor somente como recurso opcional, processado localmente.
- Criar estados de escuta, pensamento, fala, silêncio e erro sincronizados com a HUD.
- Disponibilizar botão físico/visual para desativar o microfone e não iniciar escuta sem consentimento.

### 9. Pilot — controle assistido do computador

- Começar pelo Windows, com captura de tela solicitada pelo usuário.
- Priorizar árvore de acessibilidade e nomes de controles; OCR/visão local como fallback.
- Permitir tarefas delimitadas de navegação e preenchimento em aplicativos autorizados.
- Exigir prévia e confirmação para enviar, excluir, instalar, comprar ou alterar dados.
- Implementar parada de emergência por tecla e interrupção ao detectar intervenção do usuário.
- Bloquear campos de senha e dados financeiros; não armazenar capturas desnecessariamente.

### 10. Avaliação e melhoria contínua

- Criar conjunto local de perguntas de teste para chat, RAG, pesquisa e ferramentas.
- Medir qualidade, latência, falhas, uso de tokens e consumo de memória.
- Comparar modelos e prompts antes de trocar configurações padrão.
- Usar feedback explícito para ajustar roteamento e seleção de skills, sem retreinar automaticamente o modelo.
- Adicionar painel local de traces, resultados e regressões.

### 11. Orquestração de agentes especialistas

- Criar agentes especializados que compartilhem as mesmas políticas e ferramentas.
- Exemplo: pesquisador, analista de documentos, assistente teológico e executor de planilhas.
- Permitir delegação de subtarefas e consolidação de resultados.
- Registrar quem executou cada etapa e quais evidências sustentam a resposta.
- Evitar agentes autônomos em cadeia sem limite de custo, tempo, chamadas e permissões.

## Ordem recomendada de implementação

| Etapa | Entrega | Prioridade |
|---|---|---|
| P0 | HUD acionável pelo chat | Em implementação nesta branch |
| P1 | Deep Research + fontes + timeline de execução | Muito alta |
| P2 | Skills + permissões + MCP controlado | Alta |
| P3 | Memória avançada + roteador de modelos | Alta |
| P4 | Agendador confiável + observabilidade | Média |
| P5 | Voz hands-free + palavra de ativação | Média |
| P6 | Pilot de controle do computador | Posterior, alto cuidado de segurança |
| P7 | Avaliações + agentes especialistas | Evolução contínua |

## Princípios que não devem ser sacrificados

1. Ollama local continua sendo o padrão.
2. Recursos pesados e serviços auxiliares são opcionais e carregados sob demanda.
3. Nenhuma ação sensível acontece sem política explícita e confirmação.
4. A HUD não deve ser confundida com autonomia ou escuta contínua.
5. Dados pessoais, documentos e memórias não são enviados a provedores externos sem autorização.
6. Cada nova capacidade precisa de testes automatizados e de um modo claro de desligá-la.
