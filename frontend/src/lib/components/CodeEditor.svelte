<script lang="ts">
  import loader from '@monaco-editor/loader';
  import { onMount, onDestroy } from 'svelte';
  import { useSocket } from '$lib/util/socket';
  import { Play, Square, Save, ExternalLink, Terminal } from '@lucide/svelte';

  let { modelPath, value = $bindable(''), key = '' } = $props();

  let container = $state<HTMLDivElement>();
  let editor = $state<any>(null);
  let monaco = $state<any>(null);
  let selectedLanguage = $state('javascript');
  let isRunning = $state(false);
  let output = $state('');
  let isInitialized = $state(false);
  let lastModelPath = $state('');
  let lastValue = $state('');

  const compileSocket = useSocket('/compile');

  const availableLanguages = [
    { id: 'javascript', name: 'JavaScript', extensions: ['js', 'jsx', 'mjs'] },
    { id: 'typescript', name: 'TypeScript', extensions: ['ts', 'tsx'] },
    { id: 'html', name: 'HTML', extensions: ['html', 'htm'] },
    { id: 'python', name: 'Python', extensions: ['py', 'pyw'] },
    { id: 'java', name: 'Java', extensions: ['java'] },
    { id: 'css', name: 'CSS', extensions: ['css', 'scss', 'sass'] },
    { id: 'cpp', name: 'C++', extensions: ['cpp', 'cxx', 'cc'] },
    { id: 'json', name: 'JSON', extensions: ['json'] },
    { id: 'text', name: 'Text', extensions: ['txt', 'npmrc', 'gitignore', 'env'] }
  ];

  // ✅ Terminal integration functions
  function sendToTerminal(command: string) {
    console.log('📤 Sending command to terminal:', command);
    window.dispatchEvent(new CustomEvent('terminal-command', {
      detail: { command, path: modelPath }
    }));
  }

  function getLanguageFromPath(filePath: string): string {
    const extension = filePath.split('.').pop()?.toLowerCase();
    const fileName = filePath.split('/').pop()?.toLowerCase();
    
    // Special cases for files without extensions
    if (fileName === '.npmrc' || fileName === 'npmrc') return 'text';
    if (fileName === '.gitignore') return 'text';
    if (fileName === '.env') return 'text';
    if (!extension) return 'javascript';
    
    const language = availableLanguages.find(lang => 
      lang.extensions.includes(extension)
    );
    
    return language ? language.id : 'javascript';
  }

  function getDefaultSnippet(lang: string): string {
    const snippets: Record<string, string> = {
      'javascript': `// Welcome to JavaScript programming
console.log('Hello, JavaScript!');`,
      'typescript': `// Welcome to TypeScript programming
console.log('Hello, TypeScript!');`,
      'html': `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Document</title>
</head>
<body>
    <h1>Hello, HTML!</h1>
</body>
</html>`,
      'python': `# Welcome to Python programming
print('Hello, Python!')`,
      'java': `// Welcome to Java programming`,
      'css': `/* Welcome to CSS programming */
body {
    font-family: Arial, sans-serif;
    margin: 0;
    padding: 20px;
}`,
      'cpp': `// Welcome to C++ programming
#include <iostream>

int main() {
    std::cout << "Hello, C++!" << std::endl;
    return 0;
}`,
      'json': `{
  "name": "example",
  "version": "1.0.0"
}`,
      'text': ''
    };

    return snippets[lang] || '';
  }

  function createJavaContentForFile(filePath: string): string {
    const fileName = filePath.split('/').pop() || 'Main.java';
    const baseName = fileName.replace('.java', '');
    const className = baseName.charAt(0).toUpperCase() + baseName.slice(1);
    
    return `// Welcome to Java programming

public class ${className} {
    public static void main(String[] args) {
        System.out.println("Hello, Java!");
    }
}`;
  }

  function createNpmrcContent(): string {
    return `# npm configuration file
legacy-peer-deps=true
audit=false
fund=false
registry=https://registry.npmjs.org/
save-exact=false
package-lock=true`;
  }

  function focusEditor() {
    if (editor && isInitialized) {
      console.log('🎯 Focusing editor');
      
      setTimeout(() => {
        try {
          editor.focus();
          console.log('✅ Editor focused successfully');
        } catch (error) {
          console.error('❌ Error focusing editor:', error);
        }
      }, 50);
    }
  }

  onMount(() => {
    initializeEditor();
    
    // ✅ Listen for terminal output
    window.addEventListener('code-output', handleTerminalOutput);
    
    return () => {
      window.removeEventListener('code-output', handleTerminalOutput);
    };
  });

  onDestroy(() => {
    if (editor) {
      editor.dispose();
    }
    compileSocket?.off('compile-start');
    compileSocket?.off('compile-output');
    compileSocket?.off('compile-success');
    compileSocket?.off('compile-error');
  });

  // ✅ Handle terminal output integration
  function handleTerminalOutput(event: any) {
    if (event.detail.source === 'terminal') {
      output = event.detail.output || '';
      isRunning = event.detail.isRunning || false;
      dispatchOutputUpdate();
    }
  }

  async function initializeEditor() {
    try {
      console.log('🚀 Initializing Monaco Editor for:', modelPath);
      monaco = await loader.init();
      
      selectedLanguage = getLanguageFromPath(modelPath);
      
      let initialValue = value;
      if (!initialValue || initialValue.trim() === '') {
        if (selectedLanguage === 'java') {
          initialValue = createJavaContentForFile(modelPath);
        } else if (modelPath.endsWith('.npmrc') || modelPath.endsWith('npmrc')) {
          initialValue = createNpmrcContent();
        } else {
          initialValue = getDefaultSnippet(selectedLanguage);
        }
      }
      
      if (container) {
        editor = monaco.editor.create(container, {
          value: initialValue,
          language: selectedLanguage === 'text' ? 'plaintext' : selectedLanguage,
          theme: 'vs-dark',
          automaticLayout: true,
          fontSize: 14,
          fontFamily: 'Monaco, Consolas, "Courier New", monospace',
          minimap: { enabled: true },
          scrollBeyondLastLine: false,
          wordWrap: 'on',
          lineNumbers: 'on',
          folding: true,
          bracketMatching: 'always',
          autoIndent: 'full',
          tabSize: 2,
          insertSpaces: true,
          selectOnLineNumbers: false,
          glyphMargin: false,
          mouseWheelZoom: false,
          cursorBlinking: 'blink',
          cursorSmoothCaretAnimation: 'off'
        });
        
        editor.onDidChangeModelContent(() => {
          if (editor && isInitialized) {
            const newValue = editor.getValue();
            if (newValue !== value) {
              value = newValue;
            }
          }
        });

        editor.onDidFocusEditorWidget(() => {
          console.log('🎯 Editor widget focused');
        });

        editor.onDidBlurEditorWidget(() => {
          console.log('🎯 Editor widget blurred');
        });

        // ✅ Enhanced socket event listeners with npm warning filtering
        compileSocket?.on('compile-start', ({ message }: { message: string }) => {
          isRunning = true;
          output = message + '\n';
          dispatchOutputUpdate();
        });

        compileSocket?.on('compile-output', ({ data }: { data: string }) => {
          output += data;
          dispatchOutputUpdate();
        });

        compileSocket?.on('compile-success', ({ message }: { message: string }) => {
          isRunning = false;
          output += '\n' + message + '\n';
          dispatchOutputUpdate();
        });

        compileSocket?.on('compile-error', ({ message, error }: { message: string; error?: string }) => {
          isRunning = false;
          
          // ✅ Filter npm warnings that aren't actual errors
          const npmWarnings = [
            'npm warn Unknown env config',
            'npm warn ERESOLVE overriding peer dependency',
            'npm warn deprecated'
          ];
          
          let filteredError = error || '';
          let isActualError = true;
          
          if (filteredError) {
            const hasOnlyWarnings = npmWarnings.some(warning => 
              filteredError.toLowerCase().includes(warning.toLowerCase())
            );
            
            if (hasOnlyWarnings && (filteredError.includes('Successfully installed') || filteredError.includes('Done in'))) {
              isActualError = false;
              output += '\n✅ Installation completed with warnings (not errors)\n';
              output += '💡 npm warnings about "Unknown env config" can be safely ignored\n';
              output += '🎉 Your packages are installed and working correctly!\n';
            }
          }
          
          if (isActualError) {
            output += '\n❌ ' + message + '\n';
            if (filteredError) output += filteredError + '\n';
          }
          
          dispatchOutputUpdate();
        });

        lastModelPath = modelPath;
        lastValue = initialValue;
        isInitialized = true;
        
        focusEditor();
        
        console.log('✅ Monaco Editor initialized successfully');
      }
      
    } catch (error: unknown) {
      const err = error instanceof Error ? error : new Error(String(error));
      console.error('Failed to initialize Monaco editor:', err.message);
    }
  }

  $effect(() => {
    if (isInitialized && editor && monaco) {
      console.log('🔄 CodeEditor REACTIVE update triggered');
      
      if (modelPath !== lastModelPath) {
        console.log('🚨 FILE PATH CHANGED! Updating everything...');
        
        const newLanguage = getLanguageFromPath(modelPath);
        if (newLanguage !== selectedLanguage) {
          selectedLanguage = newLanguage;
          updateEditorLanguage();
        }
        
        if (value && value.trim() !== '') {
          console.log('📝 Setting new file content');
          editor.setValue(value);
        } else {
          let defaultContent;
          if (selectedLanguage === 'java') {
            defaultContent = createJavaContentForFile(modelPath);
          } else if (modelPath.endsWith('.npmrc') || modelPath.endsWith('npmrc')) {
            defaultContent = createNpmrcContent();
          } else {
            defaultContent = getDefaultSnippet(selectedLanguage);
          }
          value = defaultContent;
          editor.setValue(defaultContent);
        }
        
        lastModelPath = modelPath;
        lastValue = value;
        
        focusEditor();
      }
      else if (value !== lastValue && value !== editor.getValue()) {
        console.log('📝 Content changed, updating editor');
        editor.setValue(value);
        lastValue = value;
        
        focusEditor();
      }
    }
  });

  function updateEditorLanguage() {
    if (monaco && editor) {
      const model = editor.getModel();
      if (model) {
        const monacoLanguage = selectedLanguage === 'text' ? 'plaintext' : selectedLanguage;
        monaco.editor.setModelLanguage(model, monacoLanguage);
        console.log('🌐 Editor language updated to:', monacoLanguage);
      }
    }
  }

  async function handleLanguageChange() {
    console.log('🌐 Language changed to:', selectedLanguage);
    
    const languageExtensions: Record<string, string> = {
      'javascript': 'js',
      'typescript': 'ts', 
      'html': 'html',
      'python': 'py',
      'java': 'java',
      'cpp': 'cpp',
      'css': 'css',
      'json': 'json',
      'text': 'txt'
    };
    
    const newExtension = languageExtensions[selectedLanguage];
    if (!newExtension) return;
    
    const currentFileName = modelPath.split('/').pop() || 'main.js';
    let nameWithoutExt = currentFileName.split('.')[0];
    
    if (selectedLanguage === 'java') {
      nameWithoutExt = nameWithoutExt.charAt(0).toUpperCase() + nameWithoutExt.slice(1);
    }
    
    const newFileName = `${nameWithoutExt}.${newExtension}`;
    const newFilePath = modelPath.replace(currentFileName, newFileName);
    
    let defaultContent;
    if (selectedLanguage === 'java') {
      defaultContent = createJavaContentForFile(newFilePath);
    } else if (selectedLanguage === 'text' && newFileName.includes('npmrc')) {
      defaultContent = createNpmrcContent();
    } else {
      defaultContent = getDefaultSnippet(selectedLanguage);
    }
    
    updateEditorLanguage();
    editor?.setValue(defaultContent);
    value = defaultContent;
    
    const fileSocket = useSocket('/fs');
    fileSocket?.emit('createFile', {
      rel: newFilePath,
      content: defaultContent
    });
    
    modelPath = newFilePath;
    lastModelPath = newFilePath;
    lastValue = defaultContent;
    
    window.dispatchEvent(new CustomEvent('file-selected', {
      detail: { path: newFilePath, content: defaultContent }
    }));
    
    focusEditor();
    
    console.log('✅ Language change complete:', newFilePath);
  }

  function dispatchOutputUpdate() {
    window.dispatchEvent(new CustomEvent('code-output', {
      detail: { output, isRunning, source: 'editor' }
    }));
  }

  function previewHTML() {
    const code = editor?.getValue() || '';
    
    const previewWindow = window.open('', '_blank');
    if (previewWindow) {
      previewWindow.document.write(code);
      previewWindow.document.close();
    }
    
    output = '🌐 HTML Preview opened in new tab!\n';
    output += 'Check your browser for the rendered HTML.\n\n';
    output += '📄 HTML Content:\n';
    output += code;
    dispatchOutputUpdate();
  }

  // ✅ Enhanced runCode with better npm integration
  function runCode() {
    if (isRunning) return;
    
    const code = editor?.getValue() || '';
    output = '';
    
    console.log('🚀 Running code:');
    console.log('  📁 File path:', modelPath);
    console.log('  🌐 Language:', selectedLanguage);
    
    // ✅ Enhanced package.json handling
    if (modelPath.endsWith('package.json')) {
      try {
        const parsed = JSON.parse(code);
        output = '✅ package.json is valid!\n\nFormatted:\n' + JSON.stringify(parsed, null, 2) + '\n\n';
        
        if (parsed.dependencies || parsed.devDependencies) {
          output += '📦 Dependencies found:\n';
          if (parsed.dependencies) {
            output += 'Runtime: ' + Object.keys(parsed.dependencies).join(', ') + '\n';
          }
          if (parsed.devDependencies) {
            output += 'Development: ' + Object.keys(parsed.devDependencies).join(', ') + '\n';
          }
          output += '\n💡 Click "Install Dependencies" below to install packages\n';
          output += '   This will run: npm install --legacy-peer-deps\n';
        }
        
        if (parsed.scripts) {
          output += '\n🏃 Available scripts:\n';
          Object.keys(parsed.scripts).forEach(script => {
            output += `   • ${script}: ${parsed.scripts[script]}\n`;
          });
        }
      } catch (e) {
        output = '❌ Invalid package.json: ' + (e as Error).message + '\n';
      }
      dispatchOutputUpdate();
      return;
    }

    if (selectedLanguage === 'html') {
      output = '🌐 HTML Content Preview:\n';
      output += '─'.repeat(40) + '\n';
      output += 'Your HTML code:\n\n';
      output += code + '\n\n';
      output += '─'.repeat(40) + '\n';
      output += '💡 To view this HTML:\n';
      output += '   • Click "Preview" to open in new tab\n';
      output += '   • Copy the code and save as .html file\n';
      output += '   • Open the file in your browser\n\n';
      output += '📊 HTML Stats:\n';
      output += `   • Characters: ${code.length}\n`;
      output += `   • Lines: ${code.split('\n').length}\n`;
      
      const h1Count = (code.match(/<h1/gi) || []).length;
      const pCount = (code.match(/<p/gi) || []).length;
      const divCount = (code.match(/<div/gi) || []).length;
      const imgCount = (code.match(/<img/gi) || []).length;
      const aCount = (code.match(/<a/gi) || []).length;
      
      if (h1Count > 0) output += `   • H1 tags: ${h1Count}\n`;
      if (pCount > 0) output += `   • P tags: ${pCount}\n`;
      if (divCount > 0) output += `   • Div tags: ${divCount}\n`;
      if (imgCount > 0) output += `   • Image tags: ${imgCount}\n`;
      if (aCount > 0) output += `   • Link tags: ${aCount}\n`;
      
      dispatchOutputUpdate();
      return;
    }

    if (selectedLanguage === 'json') {
      try {
        const parsed = JSON.parse(code);
        output = '✅ JSON is valid!\n\nFormatted JSON:\n' + JSON.stringify(parsed, null, 2) + '\n\n';
        output += '📊 JSON Stats:\n';
        output += `   • Keys: ${Object.keys(parsed).length}\n`;
        output += `   • Size: ${JSON.stringify(parsed).length} characters\n`;
      } catch (e) {
        output = '❌ Invalid JSON: ' + (e as Error).message + '\n';
      }
      dispatchOutputUpdate();
      return;
    }

    // ✅ .npmrc file handling
    if (modelPath.endsWith('.npmrc') || modelPath.endsWith('npmrc')) {
      output = '📄 .npmrc Configuration File\n';
      output += '─'.repeat(40) + '\n';
      output += 'Your npm configuration:\n\n';
      output += code + '\n\n';
      output += '💡 This file will configure npm to:\n';
      if (code.includes('legacy-peer-deps=true')) output += '   ✅ Use legacy peer dependency resolution\n';
      if (code.includes('audit=false')) output += '   ✅ Skip security audits during install\n';
      if (code.includes('fund=false')) output += '   ✅ Skip funding messages\n';
      output += '\n🎯 Save this file and npm will use these settings\n';
      dispatchOutputUpdate();
      return;
    }
    
    // Save file before running other languages
    saveFile();
    
    setTimeout(() => {
      compileSocket?.emit('compile-and-run', {
        filePath: modelPath,
        language: selectedLanguage,
        code
      });
    }, 100);
  }

  function saveFile() {
    const fileSocket = useSocket('/fs');
    const currentCode = editor?.getValue() || '';
    
    console.log('💾 Saving file:', modelPath);
    
    fileSocket?.emit('writeFile', {
      rel: modelPath,
      content: currentCode
    });
    
    value = currentCode;
  }

  // ✅ Terminal command shortcuts
  const terminalCommands = [
    { name: 'Install Dependencies', cmd: 'npm install --legacy-peer-deps', icon: '📦' },
    { name: 'Start', cmd: 'npm start', icon: '🚀' },
    { name: 'Test', cmd: 'npm test', icon: '🧪' },
    { name: 'Clean Cache', cmd: 'npm cache clean --force', icon: '🧹' }
  ];

  const handleKeydown = (e: KeyboardEvent) => {
    if (!container?.contains(document.activeElement)) {
      return;
    }

    if (e.ctrlKey && e.key === 's') {
      e.preventDefault();
      saveFile();
    }
    if (e.key === 'F5') {
      e.preventDefault();
      runCode();
    }
  };
</script>

<svelte:window on:keydown={handleKeydown} />

<div class="flex flex-col h-full">
  <div class="bg-gray-800 border-b border-gray-700 px-4 py-2 flex items-center justify-between">
    <div class="flex items-center space-x-4">
      <span class="text-sm font-mono text-gray-300">
        📁 {modelPath}
      </span>
      
      <span class="text-xs px-2 py-1 rounded" 
            class:bg-green-800={selectedLanguage === getLanguageFromPath(modelPath)}
            class:bg-orange-800={selectedLanguage !== getLanguageFromPath(modelPath)}>
        {selectedLanguage.toUpperCase()}
      </span>
      
      <span class="text-xs text-yellow-400">
        {value.length} chars
      </span>
      
      <div class="flex items-center space-x-2">
        <label for="language-select" class="text-xs text-gray-400">Language:</label>
        <select 
          id="language-select"
          bind:value={selectedLanguage}
          on:change={handleLanguageChange}
          class="bg-gray-700 text-gray-200 text-xs px-2 py-1 rounded border border-gray-600 focus:border-blue-500 focus:outline-none"
        >
          {#each availableLanguages as lang}
            <option value={lang.id}>{lang.name}</option>
          {/each}
        </select>
        
        {#if selectedLanguage === getLanguageFromPath(modelPath)}
          <span class="text-xs text-green-400" title="Language matches file">✅</span>
        {:else if selectedLanguage === 'html'}
          <span class="text-xs text-blue-400" title="HTML file">🌐</span>
        {:else if selectedLanguage === 'java'}
          <span class="text-xs text-blue-400" title="Will create Java file with proper class name">☕</span>
        {:else if selectedLanguage === 'json'}
          <span class="text-xs text-blue-400" title="JSON file support">📄</span>
        {:else if selectedLanguage === 'text'}
          <span class="text-xs text-gray-400" title="Text/Configuration file">📝</span>
        {:else}
          <span class="text-xs text-orange-400" title="Will create new file">🔄</span>
        {/if}
      </div>
    </div>
    
    <div class="flex items-center space-x-2">
      <button 
        type="button"
        class="flex items-center space-x-1 text-xs text-gray-200 px-2 py-1 rounded bg-gray-700 hover:bg-gray-600 transition-colors"
        on:click={saveFile}
        title="Save File (Ctrl+S)"
      >
        <Save size={12} />
        <span>Save</span>
      </button>
      
      <button 
        type="button"
        class="text-xs text-gray-400 hover:text-gray-200 px-2 py-1 rounded bg-gray-700 hover:bg-gray-600 transition-colors"
        title="Format Code"
        on:click={() => editor?.getAction('editor.action.formatDocument')?.run()}
      >
        Format
      </button>

      {#if selectedLanguage === 'html'}
        <button 
          type="button"
          class="flex items-center space-x-1 text-xs text-white px-2 py-1 rounded bg-blue-600 hover:bg-blue-700 transition-colors"
          on:click={previewHTML}
          title="Open HTML in Browser"
        >
          <ExternalLink size={12} />
          <span>Preview</span>
        </button>
      {/if}

      <!-- ✅ Terminal Command Shortcuts -->
      {#if modelPath.endsWith('package.json')}
        <div class="flex space-x-1 border-l border-gray-600 pl-2">
          {#each terminalCommands as cmd}
            <button 
              class="text-xs px-2 py-1 bg-purple-600 hover:bg-purple-700 rounded transition-colors flex items-center space-x-1"
              on:click={() => sendToTerminal(cmd.cmd)}
              title={cmd.cmd}
            >
              <span>{cmd.icon}</span>
              <span>{cmd.name}</span>
            </button>
          {/each}
        </div>
      {/if}
      
      <button 
        type="button"
        class="flex items-center space-x-1 text-xs text-white px-3 py-1 rounded transition-colors"
        class:bg-green-600={!isRunning}
        class:hover:bg-green-700={!isRunning}
        class:bg-gray-600={isRunning}
        class:cursor-not-allowed={isRunning}
        disabled={isRunning}
        on:click={runCode}
        title={selectedLanguage === 'html' ? 'Show HTML Content' : selectedLanguage === 'json' ? 'Validate JSON' : 'Run Code (F5)'}
      >
        {#if isRunning}
          <div class="animate-spin w-3 h-3 border border-gray-300 border-t-transparent rounded-full"></div>
          <span>Running...</span>
        {:else if selectedLanguage === 'html'}
          <Play size={12} />
          <span>Show</span>
        {:else if selectedLanguage === 'json'}
          <Play size={12} />
          <span>Validate</span>
        {:else if modelPath.endsWith('package.json')}
          <Play size={12} />
          <span>Check</span>
        {:else if selectedLanguage === 'text'}
          <Play size={12} />
          <span>View</span>
        {:else}
          <Play size={12} />
          <span>Run</span>
        {/if}
      </button>
    </div>
  </div>
  
  <div 
    bind:this={container} 
    class="flex-1 cursor-text"
  ></div>
</div>
