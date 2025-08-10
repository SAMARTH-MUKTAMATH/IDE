<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { useSocket } from '$lib/util/socket';
  import { terminalStore } from '$lib/stores/terminal';

  interface TerminalTab {
    id: string;
    type: 'cmd' | 'shell' | 'powershell';
    name: string;
    output: string;
    isActive: boolean;
    currentDirectory: string;
  }

  const socket = useSocket('/term');
  let terminals: TerminalTab[] = [];
  let activeTerminalId = '';
  let currentCommand = '';
  let cursorPosition = 0;
  let isReady = false;
  let isConnected = false;
  let outputContainers: { [key: string]: HTMLDivElement } = {};
  let commandHistory: string[] = [];
  let historyIndex = -1;
  let showTerminalDropdown = false;
  let isTerminalCollapsed = false;
  let terminalContainer: HTMLDivElement;
  let terminalHeight = 400;
  
  // Resizing variables
  let isResizing = false;
  let startY = 0;
  let startHeight = 0;
  let resizeHandle: HTMLDivElement;
  
  const MIN_HEIGHT = 200;
  const MAX_HEIGHT = window?.innerHeight ? Math.floor(window.innerHeight * 0.8) : 800;

  // Subscribe to terminal store
  terminalStore.subscribe(state => {
    isTerminalCollapsed = state.isCollapsed;
    terminalHeight = state.height;
  });

  // ✅ COMPLETE MESSAGE FILTERING - Including npm warnings
  function filterWelcomeMessage(text: string): string {
    if (!text) return text;
    
    const unwantedPatterns = [
      // Welcome messages
      /🚀\s*Terminal Manager Ready!\s*/g,
      /Terminal Manager Ready!\s*/g,
      /\$\s*Welcome to Multi-Terminal!\s*/g,
      /Welcome to Multi-Terminal!\s*/g,
      /\$\s*Welcome to Bash Shell!\s*/g,
      /Welcome to Bash Shell!\s*/g,
      /Code outputs go to Output Panel\.?\s*/g,
      /\$\s*Welcome to(?!\s+PowerShell).*?!\s*/g,
      /Welcome to(?!\s+PowerShell).*?!\s*/g,
      
      // npm warning patterns
      /npm warn Unknown env config "verify-deps-before-run".*?\n/g,
      /npm warn Unknown env config "_jsr-registry".*?\n/g,
      /npm warn Unknown env config.*?This will stop working.*?\n/g,
      /npm warn ERESOLVE overriding peer dependency.*?\n/g,
      /npm warn While resolving.*?\n/g,
      /npm warn Found.*?\n/g,
      /npm warn Could not resolve dependency.*?\n/g,
      /npm warn Conflicting peer dependency.*?\n/g,
      /npm warn tar TAR_ENTRY_ERROR.*?\n/g,
      
      // Clean up artifacts
      /^\$+\s*/gm,
      /\$\s*\$\s*/g,
      /\$\s*npm init\s*/g,
      /npm init\s*/g,
      /^\s*\n/gm,
      /\n\s*\n\s*\n/g
    ];
    
    let filtered = text;
    unwantedPatterns.forEach(pattern => {
      filtered = filtered.replace(pattern, '');
    });
    
    filtered = filtered.replace(/^\s+/, '').replace(/\s+$/, '');
    return filtered;
  }

  function parseAnsiToHtml(text: string): string {
    let result = filterWelcomeMessage(text);
    
    result = result
      .replace(/\x1b\[[0-9]*[ABCD]/g, '')
      .replace(/\x1b\[2J/g, '')
      .replace(/\x1b\[H/g, '')
      .replace(/\x1b\[K/g, '')
      .replace(/\r/g, '');

    // Apply colors
    const colorMap: { [key: string]: string } = {
      '\x1b[30m': '<span style="color: #000000">',
      '\x1b[31m': '<span style="color: #cd3131">',
      '\x1b[32m': '<span style="color: #0dbc79">',
      '\x1b[33m': '<span style="color: #e5e510">',
      '\x1b[34m': '<span style="color: #2472c8">',
      '\x1b[35m': '<span style="color: #bc3fbc">',
      '\x1b[36m': '<span style="color: #11a8cd">',
      '\x1b[37m': '<span style="color: #e5e5e5">',
      '\x1b[90m': '<span style="color: #666666">',
      '\x1b[91m': '<span style="color: #f14c4c">',
      '\x1b[92m': '<span style="color: #23d18b">',
      '\x1b[93m': '<span style="color: #f5f543">',
      '\x1b[94m': '<span style="color: #3b8eea">',
      '\x1b[95m': '<span style="color: #d670d6">',
      '\x1b[96m': '<span style="color: #29b8db">',
      '\x1b[97m': '<span style="color: #ffffff">',
      '\x1b[0m': '</span>',
      '\x1b[39m': '</span>',
      '\x1b[49m': '</span>',
      '\x1b[1m': '<span style="font-weight: bold">',
      '\x1b[2m': '<span style="opacity: 0.6">',
      '\x1b[3m': '<span style="font-style: italic">',
      '\x1b[4m': '<span style="text-decoration: underline">',
      '\x1b[22m': '</span>',
      '\x1b[23m': '</span>',
      '\x1b[24m': '</span>',
    };

    Object.keys(colorMap).forEach(ansi => {
      const regex = new RegExp(ansi.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
      result = result.replace(regex, colorMap[ansi]);
    });

    result = result.replace(/\x1b\[[0-9;]*[mGKHJ]/g, '');

    // Make URLs clickable
    result = result.replace(
      /(https?:\/\/[^\s<>"']+|(?:localhost|127\.0\.0\.1|0\.0\.0\.0):[0-9]+)/gi,
      '<a href="$1" target="_blank" class="terminal-link">$1</a>'
    );

    return result;
  }

  // Resize functionality
  function startResize(event: MouseEvent) {
    isResizing = true;
    startY = event.clientY;
    startHeight = terminalHeight;
    
    document.addEventListener('mousemove', handleResize);
    document.addEventListener('mouseup', stopResize);
    document.body.style.cursor = 'ns-resize';
    document.body.style.userSelect = 'none';
    
    event.preventDefault();
  }

  function handleResize(event: MouseEvent) {
    if (!isResizing) return;
    
    const deltaY = startY - event.clientY;
    const newHeight = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, startHeight + deltaY));
    
    terminalHeight = newHeight;
    terminalStore.update(state => ({
      ...state,
      height: newHeight
    }));
  }

  function stopResize() {
    isResizing = false;
    document.removeEventListener('mousemove', handleResize);
    document.removeEventListener('mouseup', stopResize);
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
  }

  onMount(() => {
    console.log('🚀 Terminal component mounting...');
    
    if (window?.innerHeight) {
      const dynamicMaxHeight = Math.floor(window.innerHeight * 0.8);
      if (terminalHeight > dynamicMaxHeight) {
        terminalHeight = dynamicMaxHeight;
      }
    }
    
    // Listen for commands from Monaco Editor
    window.addEventListener('terminal-command', handleEditorCommand);
    
    if (socket?.connected) {
      console.log('✅ Socket already connected');
      isConnected = true;
      isReady = true;
      if (terminals.length === 0) {
        createTerminal('powershell');
      }
    }

    socket?.on('terminal-code-output', (data) => {
      console.log('📊 Terminal code output received:', data);
      
      window.dispatchEvent(new CustomEvent('code-output', {
        detail: {
          output: data.output,
          isRunning: false,
          source: 'terminal',
          command: data.command,
          exitCode: data.exitCode,
          isSuccess: data.isSuccess
        }
      }));
    });

    socket?.on('connect', () => {
      console.log('✅ Socket connected to /term namespace');
      isConnected = true;
      isReady = true;
      if (terminals.length === 0) {
        createTerminal('powershell');
      }
    });

    socket?.on('terminal-ready', ({ message }: { message: string }) => {
      console.log('🎯 Terminal ready message received:', message);
      isReady = true;
      isConnected = true;
      
      if (terminals.length === 0) {
        createTerminal('powershell');
      }
      
      const filteredMessage = filterWelcomeMessage(message);
      if (filteredMessage.trim() && filteredMessage.includes('PowerShell')) {
        const activeTerminal = terminals.find(t => t.isActive);
        if (activeTerminal) {
          activeTerminal.output += parseAnsiToHtml(filteredMessage) + '\n';
          terminals = [...terminals];
          scrollToBottom(activeTerminal.id);
        }
      }
    });

    socket?.on('data', (data: string) => {
      console.log('📨 Received data:', data);
      
      if (!isConnected) {
        isConnected = true;
      }
      
      isReady = true;
      
      const filteredData = filterWelcomeMessage(data);
      
      if (!filteredData.trim() || 
          filteredData.includes('Terminal Manager') || 
          filteredData.includes('Multi-Terminal') || 
          filteredData.includes('npm init')) {
        console.log('🚫 Blocked unwanted message:', data);
        return;
      }
      
      if (terminals.length === 0) {
        console.log('🆕 Creating default PowerShell terminal');
        const defaultTerminal = createTerminalWithoutEmit('powershell');
        
        if (filteredData.trim()) {
          defaultTerminal.output += parseAnsiToHtml(filteredData);
        }
        
        terminals = [defaultTerminal];
        activeTerminalId = defaultTerminal.id;
        setTimeout(() => scrollToBottom(defaultTerminal.id), 100);
        return;
      }
      
      const activeTerminal = terminals.find(t => t.isActive);
      if (activeTerminal) {
        activeTerminal.output += parseAnsiToHtml(filteredData);
        terminals = [...terminals];
        scrollToBottom(activeTerminal.id);
      }
    });

    socket?.on('terminal-created', ({ sessionId, type, message }: { sessionId: string; type: string; message: string }) => {
      console.log('✅ Terminal created:', { sessionId, type });
      const terminal = terminals.find(t => t.id === sessionId);
      if (terminal) {
        const filteredMessage = filterWelcomeMessage(message);
        
        if (filteredMessage.trim() && 
            (filteredMessage.includes('PowerShell') || 
             (!filteredMessage.includes('Terminal Manager') && 
              !filteredMessage.includes('Multi-Terminal')))) {
          terminal.output += parseAnsiToHtml(filteredMessage) + '\n';
          terminals = [...terminals];
          scrollToBottom(sessionId);
        }
      }
    });

    socket?.on('terminal-output', ({ sessionId, data }: { sessionId: string; data: string }) => {
      const terminal = terminals.find(t => t.id === sessionId);
      if (terminal) {
        const filteredData = filterWelcomeMessage(data);
        
        if (!filteredData.trim() || 
            filteredData.includes('Terminal Manager') || 
            filteredData.includes('Multi-Terminal') || 
            filteredData.includes('npm init')) {
          console.log('🚫 Blocked terminal output:', data);
          return;
        }
        
        terminal.output += parseAnsiToHtml(filteredData);
        terminals = [...terminals];
        scrollToBottom(sessionId);
      }
    });

    socket?.on('terminal-error', ({ sessionId, error }: { sessionId: string; error: string }) => {
      const terminal = terminals.find(t => t.id === sessionId);
      if (terminal) {
        terminal.output += `\r\n❌ Error: ${error}\r\n`;
        terminals = [...terminals];
        scrollToBottom(sessionId);
      }
    });

    socket?.on('disconnect', () => {
      console.log('❌ Socket disconnected');
      isConnected = false;
      isReady = true;
      terminals.forEach(terminal => {
        terminal.output += '\n❌ Connection lost - switching to local mode\n';
      });
      terminals = [...terminals];
    });

    socket?.on('connect_error', (error: any) => {
      console.error('❌ Connection failed:', error);
      isConnected = false;
      isReady = true;
      if (terminals.length === 0) {
        createTerminal('powershell');
      }
    });

    setTimeout(() => {
      if (!isConnected) {
        console.log('⚡ Enabling local mode - creating PowerShell terminal');
        isReady = true;
        if (terminals.length === 0) {
          createTerminal('powershell');
        }
      }
    }, 1000);

    const handleGlobalKeydown = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key === '`') {
        event.preventDefault();
        toggleTerminal();
      }
    };

    const handleWindowResize = () => {
      const newMaxHeight = Math.floor(window.innerHeight * 0.8);
      if (terminalHeight > newMaxHeight) {
        terminalHeight = newMaxHeight;
        terminalStore.update(state => ({
          ...state,
          height: newMaxHeight
        }));
      }
    };

    document.addEventListener('keydown', handleGlobalKeydown);
    window.addEventListener('resize', handleWindowResize);

    const handleClickOutside = (event: MouseEvent) => {
      if (showTerminalDropdown && !(event.target as Element)?.closest('.dropdown-container')) {
        showTerminalDropdown = false;
      }
    };
    document.addEventListener('click', handleClickOutside);

    return () => {
      document.removeEventListener('keydown', handleGlobalKeydown);
      document.removeEventListener('click', handleClickOutside);
      document.removeEventListener('mousemove', handleResize);
      document.removeEventListener('mouseup', stopResize);
      window.removeEventListener('resize', handleWindowResize);
      window.removeEventListener('terminal-command', handleEditorCommand);
    };
  });

  function handleEditorCommand(event: any) {
    const { command, path } = event.detail;
    console.log('🎯 Received command from editor:', command, 'for path:', path);
    
    executeTerminalCommand(command);
  }

  function executeTerminalCommand(command: string) {
    const activeTerminal = terminals.find(t => t.isActive);
    if (!activeTerminal) return;
    
    if (command && commandHistory[commandHistory.length - 1] !== command) {
      commandHistory.push(command);
    }
    
    activeTerminal.output += `<span class="yellow-command-text">${command}</span>\n`;
    
    if (socket?.connected && isConnected) {
      socket.emit('execute-command', { 
        sessionId: activeTerminal.id, 
        command: command 
      });
    } else {
      handleLocalCommand(command, activeTerminal);
    }
    
    terminals = [...terminals];
    scrollToBottom(activeTerminal.id);
  }

  onDestroy(() => {
    socket?.off('terminal-ready');
    socket?.off('data');
    socket?.off('terminal-created');
    socket?.off('terminal-output');
    socket?.off('terminal-error');
    socket?.off('terminal-code-output');
    socket?.off('connect');
    socket?.off('disconnect');
    socket?.off('connect_error');
    
    document.removeEventListener('mousemove', handleResize);
    document.removeEventListener('mouseup', stopResize);
  });

  function toggleTerminal() {
    terminalStore.update(state => ({
      ...state,
      isCollapsed: !state.isCollapsed
    }));
  }

  function createTerminalWithoutEmit(type: 'cmd' | 'shell' | 'powershell'): TerminalTab {
    const id = `terminal-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const names = {
      cmd: 'cmd',
      shell: 'bash',
      powershell: 'powershell'
    };
    
    return {
      id,
      type,
      name: names[type],
      output: getInitialPrompt(type),
      isActive: true,
      currentDirectory: getCurrentDirectory(type)
    };
  }

  function getCurrentDirectory(type: 'cmd' | 'shell' | 'powershell'): string {
    switch (type) {
      case 'cmd':
      case 'powershell':
        return 'D:\\editor\\apps\\backend\\user_data\\workspace';
      case 'shell':
      default:
        return '~/workspace';
    }
  }

  function getInitialPrompt(type: 'cmd' | 'shell' | 'powershell'): string {
    const currentDir = getCurrentDirectory(type);
    
    switch (type) {
      case 'cmd':
        return `${currentDir}>`;
      case 'powershell':
        return `Welcome to PowerShell\nPS ${currentDir}>`;
      case 'shell':
      default:
        return `user@localhost:${currentDir}$ `;
    }
  }

  function createTerminal(type: 'cmd' | 'shell' | 'powershell') {
    console.log('🆕 Creating terminal:', type);
    
    const id = `terminal-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
    const names = {
      cmd: 'cmd',
      shell: 'bash',
      powershell: 'powershell'
    };
    
    const newTerminal: TerminalTab = {
      id,
      type,
      name: names[type],
      output: '',
      isActive: false,
      currentDirectory: getCurrentDirectory(type)
    };
    
    terminals.forEach(t => t.isActive = false);
    newTerminal.isActive = true;
    activeTerminalId = id;
    
    terminals = [...terminals, newTerminal];
    showTerminalDropdown = false;
    currentCommand = '';
    cursorPosition = 0;
    
    if (socket?.connected && isConnected) {
      socket.emit('create-terminal', { type, sessionId: id });
    } else {
      console.log('⚡ Creating local terminal');
      newTerminal.output = getInitialPrompt(type);
      terminals = [...terminals];
    }
    
    setTimeout(() => scrollToBottom(id), 100);
  }

  function switchTerminal(terminalId: string) {
    terminals.forEach(t => t.isActive = t.id === terminalId);
    activeTerminalId = terminalId;
    terminals = [...terminals];
    currentCommand = '';
    cursorPosition = 0;
    setTimeout(() => scrollToBottom(terminalId), 50);
  }

  function closeTerminal(terminalId: string) {
    if (socket?.connected) {
      socket.emit('close-terminal', terminalId);
    }
    
    terminals = terminals.filter(t => t.id !== terminalId);
    
    if (activeTerminalId === terminalId && terminals.length > 0) {
      terminals[0].isActive = true;
      activeTerminalId = terminals[0].id;
    } else if (terminals.length === 0) {
      activeTerminalId = '';
    }
    
    terminals = [...terminals];
    currentCommand = '';
    cursorPosition = 0;
  }

  function handleTerminalClick(event: MouseEvent) {
    const target = event.target as HTMLElement;
    
    if (target.tagName === 'A' || target.closest('a')) {
      return;
    }
    
    const terminal = event.currentTarget as HTMLElement;
    const rect = terminal.getBoundingClientRect();
    const clickY = event.clientY - rect.top;
    
    focusTerminal();
    
    if (clickY > rect.height - 50) {
      const clickX = event.clientX - rect.left;
      const charWidth = 8.4;
      const activeTerminal = terminals.find(t => t.isActive);
      const promptLength = getPrompt(activeTerminal?.type || 'powershell', activeTerminal?.currentDirectory || 'D:\\editor\\apps\\backend\\user_data\\workspace').length + 1;
      const clickPosition = Math.floor((clickX - (promptLength * charWidth)) / charWidth);
      cursorPosition = Math.max(0, Math.min(currentCommand.length, clickPosition));
    }
  }

  async function copySelectedText() {
    try {
      const selection = window.getSelection();
      if (selection && selection.toString().trim()) {
        await navigator.clipboard.writeText(selection.toString());
        console.log('✅ Text copied to clipboard');
      }
    } catch (err) {
      console.error('❌ Failed to copy text:', err);
    }
  }

  // ✅ FIXED: Paste without auto-enter
  async function pasteFromClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        // ✅ FIXED: Replace newlines with spaces instead of auto-entering
        const cleanText = text.replace(/[\r\n]+/g, ' ');
        
        // Insert all characters without executing commands
        for (const char of cleanText) {
          insertCharacter(char);
        }
        
        console.log('✅ Text pasted from clipboard (no auto-enter)');
      }
    } catch (err) {
      console.error('❌ Failed to read from clipboard:', err);
    }
  }

  function handleTerminalKeydown(event: KeyboardEvent): void {
    const activeTerminal = terminals.find(t => t.isActive);
    if (!activeTerminal) return;

    if (event.ctrlKey) {
      switch (event.key) {
        case 'c':
          const selection = window.getSelection();
          if (selection && selection.toString().trim()) {
            event.preventDefault();
            copySelectedText();
            return;
          } else {
            event.preventDefault();
            if (socket?.connected) {
              socket.emit('data', '\x03');
            }
            currentCommand = '';
            cursorPosition = 0;
            activeTerminal.output += '\n^C\n' + getPrompt(activeTerminal.type, activeTerminal.currentDirectory);
            terminals = [...terminals];
            scrollToBottom(activeTerminal.id);
            return;
          }

        case 'v':
          event.preventDefault();
          pasteFromClipboard();
          return;

        case 'l':
          event.preventDefault();
          clearActiveTerminal();
          return;
      }
    }

    switch (event.key) {
      case 'Enter':
        event.preventDefault();
        executeCommand();
        break;
        
      case 'ArrowUp':
        event.preventDefault();
        navigateHistory('up');
        break;
        
      case 'ArrowDown':
        event.preventDefault();
        navigateHistory('down');
        break;

      case 'ArrowLeft':
        event.preventDefault();
        if (cursorPosition > 0) {
          cursorPosition--;
        }
        break;

      case 'ArrowRight':
        event.preventDefault();
        if (cursorPosition < currentCommand.length) {
          cursorPosition++;
        }
        break;

      case 'Home':
        event.preventDefault();
        cursorPosition = 0;
        break;

      case 'End':
        event.preventDefault();
        cursorPosition = currentCommand.length;
        break;

      case 'Backspace':
        event.preventDefault();
        if (cursorPosition > 0) {
          currentCommand = currentCommand.slice(0, cursorPosition - 1) + currentCommand.slice(cursorPosition);
          cursorPosition--;
        }
        break;

      case 'Delete':
        event.preventDefault();
        if (cursorPosition < currentCommand.length) {
          currentCommand = currentCommand.slice(0, cursorPosition) + currentCommand.slice(cursorPosition + 1);
        }
        break;

      default:
        if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
          event.preventDefault();
          insertCharacter(event.key);
        }
        break;
    }
  }

  function handleContextMenu(event: MouseEvent) {
    event.preventDefault();
    const selection = window.getSelection();
    if (selection && selection.toString().trim()) {
      copySelectedText();
    }
  }

  function insertCharacter(char: string) {
    currentCommand = currentCommand.slice(0, cursorPosition) + char + currentCommand.slice(cursorPosition);
    cursorPosition++;
  }

  function getPrompt(type: 'cmd' | 'shell' | 'powershell', currentDirectory: string): string {
    switch (type) {
      case 'cmd':
        return `${currentDirectory}>`;
      case 'powershell':
        return `PS ${currentDirectory}>`;
      case 'shell':
      default:
        return `user@localhost:${currentDirectory}$ `;
    }
  }

  function navigateHistory(direction: 'up' | 'down'): void {
    if (direction === 'up' && historyIndex > 0) {
      historyIndex--;
      currentCommand = commandHistory[historyIndex] || '';
      cursorPosition = currentCommand.length;
    } else if (direction === 'down') {
      if (historyIndex < commandHistory.length - 1) {
        historyIndex++;
        currentCommand = commandHistory[historyIndex] || '';
        cursorPosition = currentCommand.length;
      } else {
        historyIndex = commandHistory.length;
        currentCommand = '';
        cursorPosition = 0;
      }
    }
  }

  function executeCommand(): void {
    const activeTerminal = terminals.find(t => t.isActive);
    if (!activeTerminal) return;
    
    const command = currentCommand.trim();
    
    if (command && commandHistory[commandHistory.length - 1] !== command) {
      commandHistory.push(command);
    }
    historyIndex = commandHistory.length;
    
    activeTerminal.output += `<span class="yellow-command-text">${command}</span>\n`;
    
    if (socket?.connected && isConnected) {
      socket.emit('execute-command', { 
        sessionId: activeTerminal.id, 
        command: command 
      });
    } else {
      handleLocalCommand(command, activeTerminal);
    }
    
    currentCommand = '';
    cursorPosition = 0;
    terminals = [...terminals];
    scrollToBottom(activeTerminal.id);
  }

  function handleLocalCommand(command: string, terminal: TerminalTab) {
    let output = '';
    
    if (command === 'clear' || command === 'cls') {
      terminal.output = getInitialPrompt(terminal.type);
      return;
    } else if (command === 'pwd') {
      output = terminal.currentDirectory;
    } else if (command.startsWith('cd ')) {
      const newDir = command.substring(3).trim();
      if (newDir === '..') {
        const parts = terminal.currentDirectory.split(/[/\\]/);
        parts.pop();
        terminal.currentDirectory = parts.join(terminal.type === 'shell' ? '/' : '\\') || (terminal.type === 'shell' ? '/' : 'D:\\');
      } else if (newDir === '~' && terminal.type === 'shell') {
        terminal.currentDirectory = '~/workspace';
      } else {
        terminal.currentDirectory = terminal.type === 'shell' ? 
          `${terminal.currentDirectory}/${newDir}` : 
          `${terminal.currentDirectory}\\${newDir}`;
      }
    } else if (command === 'ls' || command === 'dir') {
      output = parseAnsiToHtml('\x1b[34mapp/\x1b[0m  index.js  \x1b[34mjs-vowel-counter/\x1b[0m  main.cpp  main.exe  main.js  main.ts  \x1b[34mmyproject/\x1b[0m  new-file.js  \x1b[34mnew-folder/\x1b[0m  package-lock.json  package.json  \x1b[34mtest/\x1b[0m  \x1b[34mtest-project1/\x1b[0m  test.txt  \x1b[34mtestfolder/\x1b[0m');
    } else if (command.startsWith('echo ')) {
      const text = command.substring(5);
      output = parseAnsiToHtml(text);
    } else if (command === 'help') {
      output = 'Available commands: ls, pwd, cd, clear, echo, help\nNote: Running in local mode - server connection unavailable.';
    } else if (command === 'whoami') {
      output = 'user';
    } else if (command === 'date') {
      output = new Date().toString();
    } else if (command) {
      output = terminal.type === 'cmd' ? 
        `'${command}' is not recognized as an internal or external command.` :
        terminal.type === 'powershell' ?
        `${command} : The term '${command}' is not recognized as the name of a cmdlet, function, script file, or operable program.` :
        `bash: ${command}: command not found`;
    }
    
    if (output) {
      terminal.output += `${parseAnsiToHtml(output)}\n`;
    }
    
    terminal.output += `${getPrompt(terminal.type, terminal.currentDirectory)}`;
  }

  function focusTerminal(): void {
    if (terminalContainer) {
      terminalContainer.focus();
    }
  }

  function scrollToBottom(terminalId: string): void {
    setTimeout(() => {
      const container = outputContainers[terminalId];
      if (container) {
        container.scrollTop = container.scrollHeight;
      }
    }, 10);
  }

  function clearActiveTerminal(): void {
    const activeTerminal = terminals.find(t => t.isActive);
    if (activeTerminal) {
      if (socket?.connected && isConnected) {
        socket.emit('execute-command', { 
          sessionId: activeTerminal.id, 
          command: 'clear' 
        });
      } else {
        activeTerminal.output = getInitialPrompt(activeTerminal.type);
        terminals = [...terminals];
      }
    }
  }

  $: activeTerminal = terminals.find(t => t.isActive);
  $: if (activeTerminal) {
    scrollToBottom(activeTerminal.id);
  }
</script>

<!-- Terminal Container -->
<div 
  class="terminal-wrapper fixed bottom-0 left-0 right-0 bg-gray-900 border-t border-gray-700 transition-transform duration-300 z-40"
  class:translate-y-full={isTerminalCollapsed}
  style="height: {terminalHeight}px;"
>
  <!-- Resize Handle -->
  <div 
    bind:this={resizeHandle}
    class="resize-handle absolute top-0 left-0 right-0 h-2 cursor-ns-resize bg-gray-700 hover:bg-blue-500 transition-colors duration-200 z-50 group"
    class:bg-blue-500={isResizing}
    on:mousedown={startResize}
    title="Drag to resize terminal"
  >
    <div class="resize-indicator absolute top-1 left-1/2 transform -translate-x-1/2 w-16 h-0.5 bg-gray-500 rounded opacity-60 group-hover:opacity-100 transition-opacity"></div>
  </div>

  <!-- Terminal Header -->
  <div class="terminal-header flex items-center justify-between px-4 py-2 bg-gray-800 border-b border-gray-700 mt-2">
    <div class="flex items-center space-x-4">
      <div class="flex items-center space-x-2">
        <svg class="w-4 h-4 text-gray-400" fill="currentColor" viewBox="0 0 20 20">
          <path fill-rule="evenodd" d="M2 5a2 2 0 012-2h12a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2V5zm3.293 1.293a1 1 0 011.414 0l3 3a1 1 0 010 1.414l-3 3a1 1 0 01-1.414-1.414L7.586 10 5.293 7.707a1 1 0 010-1.414zM11 12a1 1 0 100 2h3a1 1 0 100-2h-3z" clip-rule="evenodd" />
        </svg>
        <span class="text-sm font-medium text-gray-300">TERMINAL</span>
      </div>
      
      <div class="flex items-center space-x-2 text-xs text-gray-500">
        <span class="flex items-center space-x-1">
          <div class="w-2 h-2 rounded-full {isConnected ? 'bg-green-500' : 'bg-orange-500'}"></div>
          <span>{isConnected ? 'Connected' : 'Local Mode'}</span>
        </span>
        <span class="text-gray-600">|</span>
        <span>{terminalHeight}px</span>
        {#if activeTerminal}
          <span class="text-gray-600">|</span>
          <span class="text-blue-400" title="Current Directory">{activeTerminal.currentDirectory}</span>
        {/if}
      </div>
    </div>
    
    <div class="flex items-center space-x-2">
      <div class="dropdown-container relative">
        <button 
          class="flex items-center space-x-1 px-2 py-1 text-xs text-gray-400 hover:text-gray-200 hover:bg-gray-700 rounded transition-colors"
          on:click={() => showTerminalDropdown = !showTerminalDropdown}
        >
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6v6m0 0v6m0-6h6m-6 0H6"/>
          </svg>
          <svg class="w-3 h-3 transition-transform duration-200" class:rotate-180={showTerminalDropdown} fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"/>
          </svg>
        </button>
        
        {#if showTerminalDropdown}
          <div class="absolute right-0 mt-1 w-40 bg-gray-800 border border-gray-700 rounded shadow-lg py-1 z-60">
            <button 
              class="w-full text-left px-3 py-2 text-xs text-gray-300 hover:bg-gray-700 flex items-center space-x-2"
              on:click={() => createTerminal('powershell')}
            >
              <span>💙 PowerShell</span>
            </button>
            <button 
              class="w-full text-left px-3 py-2 text-xs text-gray-300 hover:bg-gray-700 flex items-center space-x-2"
              on:click={() => createTerminal('shell')}
            >
              <span>🐧 Bash</span>
            </button>
            <button 
              class="w-full text-left px-3 py-2 text-xs text-gray-300 hover:bg-gray-700 flex items-center space-x-2"
              on:click={() => createTerminal('cmd')}
            >
              <span>🪟 Command Prompt</span>
            </button>
          </div>
        {/if}
      </div>
      
      <button 
        class="p-1 text-gray-400 hover:text-gray-200 hover:bg-gray-700 rounded transition-colors"
        on:click={clearActiveTerminal}
        title="Clear terminal (Ctrl+L)"
      >
        <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/>
        </svg>
      </button>
      
      <button 
        class="p-1 text-gray-400 hover:text-gray-200 hover:bg-gray-700 rounded transition-colors"
        on:click={toggleTerminal}
        title="Toggle terminal (Ctrl+`)"
      >
        <svg class="w-4 h-4 transition-transform duration-200" class:rotate-180={isTerminalCollapsed} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 9l-7 7-7-7"/>
        </svg>
      </button>
    </div>
  </div>

  <!-- Terminal Tabs -->
  {#if terminals.length > 0}
    <div class="terminal-tabs flex items-center bg-gray-800 border-b border-gray-700 px-2 overflow-x-auto">
      {#each terminals as terminal}
        <div class="flex items-center">
          <button
            class="terminal-tab flex items-center space-x-2 px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap border-b-2 max-w-32"
            class:text-gray-200={terminal.isActive}
            class:text-gray-500={!terminal.isActive}
            class:border-blue-500={terminal.isActive}
            class:border-transparent={!terminal.isActive}
            class:bg-gray-900={terminal.isActive}
            on:click={() => switchTerminal(terminal.id)}
          >
            <span class="truncate">{terminal.name}</span>
          </button>
          
          <button
            class="ml-1 p-1 hover:bg-gray-700 rounded text-gray-500 hover:text-gray-300 transition-colors"
            on:click={() => closeTerminal(terminal.id)}
            title="Close terminal"
          >
            <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/>
            </svg>
          </button>
        </div>
      {/each}
    </div>
  {/if}
  
  <!-- Terminal Content Area -->
  <div class="terminal-content flex-1 overflow-hidden" style="height: calc(100% - 85px);">
    {#each terminals as terminal}
      <div 
        bind:this={outputContainers[terminal.id]}
        class="terminal-output h-full overflow-y-auto bg-black text-white font-mono text-sm leading-relaxed cursor-text select-text focus:outline-none"
        class:hidden={!terminal.isActive}
        on:click={handleTerminalClick}
        on:keydown={handleTerminalKeydown}
        on:contextmenu={handleContextMenu}
        bind:this={terminalContainer}
        tabindex="0"
        role="textbox"
        aria-label="Terminal for {terminal.name}"
      >
        <div class="p-4 select-text">
          <!-- ✅ FIXED: Pure yellow cursor block, no black vertical line -->
          <pre class="whitespace-pre-wrap break-words select-text">{@html terminal.output}{#if terminal.isActive}<span class="yellow-command-text select-none">{currentCommand.slice(0, cursorPosition)}<span class="yellow-cursor-block">█</span><span class="select-none">{currentCommand.slice(cursorPosition)}</span></span>{/if}</pre>
        </div>
      </div>
    {/each}
    
    {#if terminals.length === 0}
      <div class="flex items-center justify-center h-full text-gray-500">
        <div class="text-center">
          <svg class="w-16 h-16 mx-auto mb-4 text-gray-600" fill="currentColor" viewBox="0 0 20 20">
            <path fill-rule="evenodd" d="M2 5a2 2 0 012-2h12a2 2 0 012 2v10a2 2 0 01-2 2H4a2 2 0 01-2-2V5zm3.293 1.293a1 1 0 011.414 0l3 3a1 1 0 010 1.414l-3 3a1 1 0 01-1.414-1.414L7.586 10 5.293 7.707a1 1 0 010-1.414zM11 12a1 1 0 100 2h3a1 1 0 100-2h-3z" clip-rule="evenodd" />
          </svg>
          <p class="text-sm mb-4">No terminal sessions</p>
          <button 
            class="px-3 py-1 bg-blue-600 text-white text-xs rounded hover:bg-blue-700 transition-colors"
            on:click={() => createTerminal('powershell')}
          >
            Create PowerShell Terminal
          </button>
        </div>
      </div>
    {/if}
  </div>
</div>

<style>
  .rotate-180 {
    transform: rotate(180deg);
  }

  .resize-handle {
    background: linear-gradient(90deg, transparent, rgba(156, 163, 175, 0.2), transparent);
  }

  .resize-handle:hover {
    background: linear-gradient(90deg, transparent, rgba(59, 130, 246, 0.4), transparent);
  }

  .resize-handle:active,
  .resize-handle.bg-blue-500 {
    background: linear-gradient(90deg, transparent, rgba(59, 130, 246, 0.6), transparent);
  }

  /* ✅ FIXED: Pure yellow cursor block - no black vertical line */
  .yellow-cursor-block {
    background: linear-gradient(45deg, #ffeb3b, #ffd700);
    color: transparent;
    font-weight: bold;
    font-size: 14px;
    display: inline-block;
    width: 10px;
    height: 16px;
    line-height: 16px;
    text-align: center;
    border-radius: 1px;
    box-shadow: 0 0 12px rgba(255, 235, 59, 0.7), 0 0 6px rgba(255, 215, 0, 0.5);
    vertical-align: text-bottom;
    /* ✅ NO animation - solid cursor */
  }

  /* ✅ PERMANENT YELLOW COMMAND TEXT */
  .yellow-command-text {
    color: #ffeb3b !important;
    font-weight: 500;
    text-shadow: 0 0 8px rgba(255, 235, 59, 0.3);
  }

  .terminal-output a,
  .terminal-output .terminal-link {
    color: #3b8eea !important;
    text-decoration: underline !important;
    cursor: pointer !important;
    pointer-events: auto !important;
    font-weight: 600 !important;
  }

  .terminal-output a:hover,
  .terminal-output .terminal-link:hover {
    color: #6fa8ff !important;
    background-color: rgba(59, 142, 234, 0.2) !important;
    padding: 1px 3px !important;
    border-radius: 3px !important;
  }

  .terminal-output::-webkit-scrollbar {
    width: 8px;
  }
  
  .terminal-output::-webkit-scrollbar-track {
    background: #1a1a1a;
  }
  
  .terminal-output::-webkit-scrollbar-thumb {
    background: #404040;
    border-radius: 4px;
  }
  
  .terminal-output::-webkit-scrollbar-thumb:hover {
    background: #505050;
  }

  .terminal-output ::selection {
    background: rgba(100, 149, 237, 0.3);
    color: #ffffff;
  }

  .hidden {
    display: none !important;
  }

  .terminal-output {
    background: #000000;
    color: #cccccc;
  }

  .terminal-output pre {
    margin: 0;
    padding: 0;
    font-family: 'Cascadia Code', 'Fira Code', 'Monaco', 'Menlo', 'Ubuntu Mono', monospace;
    font-size: 13px;
    line-height: 1.4;
  }

  .select-text {
    -webkit-user-select: text;
    -moz-user-select: text;
    -ms-user-select: text;
    user-select: text;
  }

  .select-none {
    -webkit-user-select: none;
    -moz-user-select: none;
    -ms-user-select: none;
    user-select: none;
  }

  .terminal-tab {
    min-width: 60px;
  }

  @media (max-width: 768px) {
    .terminal-output {
      font-size: 12px;
    }
    
    .terminal-tab {
      max-width: 100px;
    }
  }

  @media (max-width: 480px) {
    .terminal-output {
      font-size: 11px;
    }
    
    .terminal-output .p-4 {
      padding: 0.75rem;
    }
    
    .terminal-tab {
      max-width: 80px;
    }
  }
</style>
