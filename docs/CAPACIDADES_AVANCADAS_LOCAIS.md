# Capacidades avançadas locais — Neno

## Voz com palavra de ativação
Na tela Conversa por voz, habilite "Ativar Neno". Enquanto essa tela estiver aberta, o frontend consulta segmentos curtos de áudio ao backend; o Vosk local procura a palavra "Neno" e inicia uma conversa quando a reconhece. O recurso não é um serviço global do Windows, não funciona com a aplicação fechada/minimizada em segundo plano e depende de microfone, Vosk e modelo pt-BR instalados. A escuta contínua consome CPU e deve ser desligada quando não estiver em uso.

## Identificação vocal
Instale `pip install -r requirements-speaker.txt`. Na tela de voz, cadastre um perfil com amostra de cinco segundos e use Identificar para comparar uma nova amostra. Os vetores ficam no SQLite local. A identificação é probabilística, pode falhar com ruído/alteração de voz e **não é autenticação**; nunca deve liberar ações, contas ou dados sensíveis. Remova perfis que não deseja manter.

## Controle do Windows
Instale `pip install -r requirements-windows.txt` no Windows. O Centro de Controle lista janelas e pode iniciar somente `notepad.exe`, `calc.exe` e `explorer.exe`, após confirmação explícita. O módulo não executa PowerShell, comandos arbitrários, digitação irrestrita, exclusão de arquivos ou ações administrativas. Sistemas não Windows reportam a capacidade como indisponível.

## Multiagentes paralelos
A equipe agora executa até três agentes simultaneamente, cada um com conexão SQLite independente e sessão persistida. Todos compartilham o mesmo modelo Ollama local, portanto paralelismo pode elevar RAM e latência e não equivale a diversidade de modelos ou verificação independente. A parada de emergência continua sendo verificada antes da execução.

## Memória inteligente
O módulo sugere fatos apenas quando encontra padrões explícitos de identidade, preferências ou projetos. A interface exige confirmação antes de salvar. A recuperação ranqueia itens existentes por sobreposição lexical, confiança e recência aproximada; não é busca vetorial nem inferência automática de fatos. As funções atuais de listar, excluir e limpar memórias continuam disponíveis.

## Configuração e validação
- Voz base: `pip install -r requirements-voice.txt`.
- Identificação vocal: `pip install -r requirements-speaker.txt`.
- Automação Windows: `pip install -r requirements-windows.txt`.
- Nenhum serviço de nuvem ou API paga é exigido por esses módulos.
- A palavra de ativação é limitada à interface aberta; wake word global exige serviço nativo persistente e configuração específica do sistema operacional.
- Execute `python -m unittest discover -s tests -p "test_*.py" -v`, `npm test` e `npm run build`.
- Testes unitários não substituem teste físico de microfone, identificação em ambiente real ou automação em uma máquina Windows.
