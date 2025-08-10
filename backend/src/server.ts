import { createServer } from 'node:http';
import express from 'express';
import { Server, Socket } from 'socket.io';
import { spawn, ChildProcess } from 'child_process';
import { promises as fs } from 'node:fs';
import { watch, FSWatcher } from 'node:fs';
import path from 'node:path';

const app = express();
app.use(express.json());

const httpServer = createServer(app);
const io = new Server(httpServer, { 
  cors: { 
    origin: ['http://localhost:5173', 'http://localhost:5174', 'http://localhost:3000'],
    methods: ['GET', 'POST']
  } 
});

const WORKSPACE_ROOT: string = path.resolve('user_data', 'workspace');

interface TerminalSession {
  id: string;
  type: 'cmd' | 'shell' | 'powershell';
  process?: ChildProcess;
  workingDirectory: string;
  isActive: boolean;
}

interface FileData {
  rel: string;
  content: string;
}

interface CreateFileData {
  rel: string;
  content?: string;
}

interface CompileData {
  filePath: string;
  language: string;
  code: string;
}

interface TerminalCreateData {
  type: 'cmd' | 'shell' | 'powershell';
  sessionId: string;
}

interface TerminalExecuteData {
  sessionId: string;
  command: string;
}

interface DirectoryItem {
  name: string;
  isDirectory: boolean;
  isFile: boolean;
  type: 'directory' | 'file';
  path: string;
}

interface CompileConfig {
  command: string;
  args: string[];
}

const activeTerminals = new Map<string, TerminalSession>();
let fsWatcher: FSWatcher | null = null;

async function ensureWorkspace(): Promise<void> {
  try {
    await fs.access(WORKSPACE_ROOT);
  } catch {
    await fs.mkdir(WORKSPACE_ROOT, { recursive: true });
    
    await fs.writeFile(path.join(WORKSPACE_ROOT, 'main.js'), 
      `// JavaScript Example
console.log("Hello, World!");

function greet(name) {
    return "Hello, " + name + "!";
}

const message = greet("JavaScript");
console.log(message);

// Modern JavaScript features
const numbers = [1, 2, 3, 4, 5];
const squares = numbers.map(n => n * n);
console.log("Squares:", squares);`);
    
    await fs.writeFile(path.join(WORKSPACE_ROOT, 'test.py'), 
      `# Python Example
def greet(name: str) -> str:
    return f"Hello, {name}!"

def main():
    name = "Python"
    print(greet(name))
    
    # List comprehension
    numbers = [1, 2, 3, 4, 5]
    squares = [x**2 for x in numbers]
    print(f"Squares: {squares}")

if __name__ == "__main__":
    main()`);
    
    await fs.writeFile(path.join(WORKSPACE_ROOT, 'Main.java'), 
      `public class Main {
    public static void main(String[] args) {
        System.out.println("Hello, Java!");
        
        Main instance = new Main();
        instance.greet("World");
        instance.calculate();
    }
    
    public void greet(String name) {
        System.out.println("Hello, " + name + "!");
    }
    
    public void calculate() {
        Calculator calc = new Calculator();
        System.out.println("5 + 3 = " + calc.add(5, 3));
        System.out.println("5 * 3 = " + calc.multiply(5, 3));
    }
}

class Calculator {
    public int add(int a, int b) {
        return a + b;
    }
    
    public int multiply(int a, int b) {
        return a * b;
    }
}`);

    await fs.writeFile(path.join(WORKSPACE_ROOT, 'example.html'), 
      `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Example HTML Page</title>
    <style>
        body {
            font-family: Arial, sans-serif;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: white;
            margin: 0;
            padding: 20px;
            text-align: center;
        }
    </style>
</head>
<body>
    <h1>Welcome to the IDE!</h1>
    <p>This is an example HTML file.</p>
    <script>
        console.log("HTML page loaded!");
    </script>
</body>
</html>`);

    await fs.writeFile(path.join(WORKSPACE_ROOT, 'styles.css'), 
      `/* CSS Example */
body {
    font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
    margin: 0;
    padding: 20px;
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
    min-height: 100vh;
    color: white;
}

.container {
    max-width: 1200px;
    margin: 0 auto;
    padding: 20px;
}

.btn {
    background: linear-gradient(45deg, #ff6b6b, #ffd93d);
    border: none;
    padding: 12px 24px;
    border-radius: 25px;
    color: white;
    font-weight: bold;
    cursor: pointer;
    transition: all 0.3s ease;
}`);
  }
}

function initializeFileWatcher(): void {
  try {
    console.log('👁️ Initializing file system watcher...');
    
    fsWatcher = watch(WORKSPACE_ROOT, { recursive: true }, async (eventType: string, filename: string | null) => {
      if (filename) {
        const fullPath: string = path.join(WORKSPACE_ROOT, filename);
        const relativePath: string = path.relative(WORKSPACE_ROOT, fullPath);
        const parentDir: string = path.dirname(relativePath);
        const baseName: string = path.basename(relativePath);
        
        try {
          const stats = await fs.stat(fullPath);
          
          if (stats.isDirectory()) {
            io.of('/fs').emit('fileSystemChange', {
              type: 'directoryAdded',
              path: relativePath,
              parentDir: parentDir === '.' ? '.' : parentDir,
              name: baseName,
              isDirectory: true
            });
          } else {
            io.of('/fs').emit('fileSystemChange', {
              type: eventType === 'change' ? 'fileChanged' : 'fileAdded',
              path: relativePath,
              parentDir: parentDir === '.' ? '.' : parentDir,
              name: baseName,
              isFile: true
            });
          }
        } catch (error: unknown) {
          io.of('/fs').emit('fileSystemChange', {
            type: 'fileRemoved',
            path: relativePath,
            parentDir: parentDir === '.' ? '.' : parentDir,
            name: baseName
          });
        }
      }
    });

    console.log('✅ File system watcher initialized');
  } catch (error: unknown) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    console.warn('⚠️ File watcher failed to initialize:', errorMessage);
  }
}

function getDefaultContentForExtension(extension: string): string {
  const defaults: Record<string, string> = {
    '.js': `// JavaScript Example
console.log("Hello, JavaScript!");

function greet(name) {
    return "Hello, " + name + "!";
}

const message = greet("World");
console.log(message);

// Modern JavaScript features
const numbers = [1, 2, 3, 4, 5];
const squares = numbers.map(n => n * n);
console.log("Squares:", squares);`,

    '.py': `# Python Example
def greet(name: str) -> str:
    return f"Hello, {name}!"

def main():
    name = "Python"
    print(greet(name))
    
    # List comprehension
    numbers = [1, 2, 3, 4, 5]
    squares = [x**2 for x in numbers]
    print(f"Squares: {squares}")

if __name__ == "__main__":
    main()`,

    '.cpp': `// C++ Example
#include <iostream>
#include <string>
#include <vector>

using namespace std;

int main() {
    string name = "C++";
    cout << "Hello, " << name << "!" << endl;
    
    vector<int> numbers = {1, 2, 3, 4, 5};
    cout << "Numbers: ";
    for (int num : numbers) {
        cout << num << " ";
    }
    cout << endl;
    
    return 0;
}`,

    '.html': `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>My Web Page</title>
    <style>
        body {
            font-family: Arial, sans-serif;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: white;
            margin: 0;
            padding: 20px;
            text-align: center;
        }
    </style>
</head>
<body>
    <h1>Hello, World!</h1>
    <p>Welcome to my webpage!</p>
    <script>
        console.log("HTML page loaded!");
    </script>
</body>
</html>`,

    '.css': `/* CSS Example */
body {
    font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
    margin: 0;
    padding: 20px;
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
    min-height: 100vh;
    color: white;
}

.container {
    max-width: 1200px;
    margin: 0 auto;
    padding: 20px;
}

.btn {
    background: linear-gradient(45deg, #ff6b6b, #ffd93d);
    border: none;
    padding: 12px 24px;
    border-radius: 25px;
    color: white;
    font-weight: bold;
    cursor: pointer;
    transition: all 0.3s ease;
}`
  };
  
  return defaults[extension] || `// New ${extension} file\nconsole.log("File created successfully!");`;
}

function createJavaContent(className: string): string {
  return `public class ${className} {
    public static void main(String[] args) {
        System.out.println("Hello from ${className}!");
        
        ${className} instance = new ${className}();
        instance.greet("Java");
        instance.calculate();
    }
    
    public void greet(String name) {
        System.out.println("Hello, " + name + "!");
    }
    
    public void calculate() {
        Calculator calc = new Calculator();
        System.out.println("5 + 3 = " + calc.add(5, 3));
        System.out.println("5 * 3 = " + calc.multiply(5, 3));
    }
}

class Calculator {
    public int add(int a, int b) {
        return a + b;
    }
    
    public int multiply(int a, int b) {
        return a * b;
    }
}`;
}

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// File system namespace
const fsNamespace = io.of('/fs');
fsNamespace.on('connection', (socket: Socket) => {
  console.log('FS client connected:', socket.id);
  
  socket.on('readDir', async (relPath: string) => {
    try {
      console.log('Reading directory:', relPath);
      const fullPath: string = path.join(WORKSPACE_ROOT, relPath || '.');
      const items = await fs.readdir(fullPath, { withFileTypes: true });
      
      const processedItems: DirectoryItem[] = items.map(item => ({
        name: item.name,
        isDirectory: item.isDirectory(),
        isFile: item.isFile(),
        type: item.isDirectory() ? 'directory' : 'file',
        path: path.join(relPath || '.', item.name)
      }));
      
      socket.emit('dir', { 
        relPath: relPath || '.', 
        items: processedItems
      });
    } catch (error: unknown) {
      const err = error instanceof Error ? error : new Error(String(error));
      console.error('Error reading directory:', err.message);
      socket.emit('error', { 
        message: 'Failed to read directory',
        path: relPath 
      });
    }
  });
  
  socket.on('readFile', async (relPath: string) => {
    try {
      console.log('Reading file:', relPath);
      const fullPath: string = path.join(WORKSPACE_ROOT, relPath);
      const content: string = await fs.readFile(fullPath, 'utf8');
      
      socket.emit('file', { 
        rel: relPath, 
        content
      });
    } catch (error: unknown) {
      const err = error instanceof Error ? error : new Error(String(error));
      console.error('Error reading file:', err.message);
      socket.emit('error', { 
        message: 'Failed to read file',
        path: relPath 
      });
    }
  });

  socket.on('writeFile', async (data: FileData) => {
    try {
      console.log('Writing file:', data.rel);
      const fullPath: string = path.join(WORKSPACE_ROOT, data.rel);
      const dir: string = path.dirname(fullPath);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(fullPath, data.content, 'utf8');
      socket.emit('fileWritten', { rel: data.rel, success: true });
    } catch (error: unknown) {
      const err = error instanceof Error ? error : new Error(String(error));
      console.error('Error writing file:', err.message);
      socket.emit('error', { 
        message: 'Failed to write file',
        path: data.rel 
      });
    }
  });

  socket.on('createFile', async (data: CreateFileData) => {
    try {
      console.log('Creating file:', data.rel);
      const fullPath: string = path.join(WORKSPACE_ROOT, data.rel);
      const dir: string = path.dirname(fullPath);
      await fs.mkdir(dir, { recursive: true });
      
      let fileContent: string = data.content || '';
      if (!data.content) {
        const extension: string = path.extname(data.rel).toLowerCase();
        
        if (extension === '.java') {
          const baseName: string = path.parse(data.rel).name;
          const className: string = baseName.charAt(0).toUpperCase() + baseName.slice(1);
          fileContent = createJavaContent(className);
        } else {
          fileContent = getDefaultContentForExtension(extension);
        }
      }
      
      await fs.writeFile(fullPath, fileContent, 'utf8');
      socket.emit('fileCreated', { 
        rel: data.rel, 
        success: true,
        content: fileContent
      });
    } catch (error: unknown) {
      const err = error instanceof Error ? error : new Error(String(error));
      console.error('❌ Error creating file:', err.message);
      socket.emit('error', { message: `Failed to create file: ${err.message}` });
    }
  });

  socket.on('createFolder', async (data: { rel: string }) => {
    try {
      console.log('Creating folder:', data.rel);
      const fullPath: string = path.join(WORKSPACE_ROOT, data.rel);
      await fs.mkdir(fullPath, { recursive: true });
      socket.emit('fileCreated', { rel: data.rel, success: true });
    } catch (error: unknown) {
      const err = error instanceof Error ? error : new Error(String(error));
      console.error('❌ Error creating folder:', err.message);
      socket.emit('error', { message: `Failed to create folder: ${err.message}` });
    }
  });

  socket.on('deleteFile', async (relPath: string) => {
    try {
      console.log('Deleting file:', relPath);
      const fullPath: string = path.join(WORKSPACE_ROOT, relPath);
      await fs.unlink(fullPath);
      socket.emit('fileDeleted', { rel: relPath, success: true });
      io.of('/fs').emit('fs-change');
    } catch (error: unknown) {
      const err = error instanceof Error ? error : new Error(String(error));
      console.error('❌ Error deleting file:', err.message);
      socket.emit('fileDeleted', { rel: relPath, success: false, error: err.message });
    }
  });

  socket.on('deleteFolder', async (relPath: string) => {
    try {
      console.log('Deleting folder:', relPath);
      const fullPath: string = path.join(WORKSPACE_ROOT, relPath);
      await fs.rm(fullPath, { recursive: true, force: true });
      socket.emit('folderDeleted', { rel: relPath, success: true });
      io.of('/fs').emit('fs-change');
    } catch (error: unknown) {
      const err = error instanceof Error ? error : new Error(String(error));
      console.error('❌ Error deleting folder:', err.message);
      socket.emit('folderDeleted', { rel: relPath, success: false, error: err.message });
    }
  });

  socket.on('disconnect', (reason: string) => {
    console.log('FS client disconnected:', socket.id, reason);
  });
});

// Compilation namespace
const compileNamespace = io.of('/compile');
compileNamespace.on('connection', (socket: Socket) => {
  console.log('Compile client connected:', socket.id);
  
  socket.on('compile-and-run', async (data: CompileData) => {
    try {
      const fileName: string = path.basename(data.filePath);
      const fileDir: string = path.dirname(path.join(WORKSPACE_ROOT, data.filePath));
      const fullPath: string = path.join(WORKSPACE_ROOT, data.filePath);
      
      await fs.mkdir(fileDir, { recursive: true });
      await fs.writeFile(fullPath, data.code, { encoding: 'utf8' });
      
      // Handle CSS analysis
      if (data.language === 'css') {
        socket.emit('compile-start', { message: `Analyzing CSS file: ${fileName}` });
        
        const lines: number = data.code.split('\n').length;
        const chars: number = data.code.length;
        const selectors: number = (data.code.match(/[^{}]+(?=\s*{)/g) || []).length;
        const properties: number = (data.code.match(/[^:;]+:/g) || []).length;
        const comments: number = (data.code.match(/\/\*[\s\S]*?\*\//g) || []).length;
        
        let output: string = `📊 CSS Analysis Results:\n`;
        output += `   • Lines: ${lines}\n`;
        output += `   • Characters: ${chars}\n`;
        output += `   • Selectors: ${selectors}\n`;
        output += `   • Properties: ${properties}\n`;
        output += `   • Comments: ${comments}\n\n`;
        
        if (data.code.includes('display: flex') || data.code.includes('flexbox')) {
          output += `✨ Uses Flexbox layout\n`;
        }
        if (data.code.includes('display: grid') || data.code.includes('grid')) {
          output += `✨ Uses CSS Grid layout\n`;
        }
        if (data.code.includes('@media')) {
          output += `📱 Contains media queries (responsive)\n`;
        }
        if (data.code.includes('linear-gradient') || data.code.includes('radial-gradient')) {
          output += `🎨 Uses CSS gradients\n`;
        }
        if (data.code.includes('transform') || data.code.includes('transition')) {
          output += `🎬 Contains animations/transitions\n`;
        }
        
        output += `\n💡 To use this CSS:\n`;
        output += `   • Link to HTML: <link rel="stylesheet" href="${fileName}">\n`;
        
        socket.emit('compile-output', { data: output, type: 'stdout' });
        socket.emit('compile-success', { 
          message: `✅ CSS analysis completed`,
          output: output,
          exitCode: 0
        });
        return;
      }
      
      const compileConfig: CompileConfig | null = getCompileConfig(data.language, fileName, fileDir);
      
      if (!compileConfig) {
        socket.emit('compile-error', { message: `Language ${data.language} not supported for compilation` });
        return;
      }
      
      socket.emit('compile-start', { message: `Running ${fileName}...` });
      
      const childProcess: ChildProcess = spawn(compileConfig.command, compileConfig.args, {
        cwd: fileDir,
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: true,
        env: process.env
      });
      
      let output: string = '';
      let errorOutput: string = '';
      
      childProcess.stdout?.on('data', (data: Buffer) => {
        const chunk: string = data.toString('utf8');
        output += chunk;
        socket.emit('compile-output', { data: chunk, type: 'stdout' });
      });
      
      childProcess.stderr?.on('data', (data: Buffer) => {
        const chunk: string = data.toString('utf8');
        errorOutput += chunk;
        socket.emit('compile-output', { data: chunk, type: 'stderr' });
      });
      
      childProcess.on('close', (code: number | null) => {
        if (code === 0) {
          socket.emit('compile-success', { 
            message: `✅ Execution completed successfully`,
            output: output || 'Program executed successfully',
            exitCode: code
          });
        } else {
          socket.emit('compile-error', { 
            message: `❌ Execution failed with exit code ${code}`,
            error: errorOutput || 'No error details available',
            exitCode: code
          });
        }
      });
      
      childProcess.on('error', (error: Error) => {
        socket.emit('compile-error', { 
          message: `Failed to start ${data.language} process: ${error.message}`,
          error: `Error: ${error.message}\nMake sure ${data.language} is installed and in your PATH`
        });
      });
      
    } catch (error: unknown) {
      const err = error instanceof Error ? error : new Error(String(error));
      console.error('🚨 Compilation error:', err);
      socket.emit('compile-error', { 
        message: `Compilation setup failed: ${err.message}`,
        error: err.stack || err.message
      });
    }
  });

  socket.on('disconnect', (reason: string) => {
    console.log('Compile client disconnected:', socket.id, reason);
  });
});

function getCompileConfig(language: string, fileName: string, workDir: string): CompileConfig | null {
  const isWindows: boolean = process.platform === 'win32';
  const baseName: string = path.parse(fileName).name;
  
  const configs: Record<string, CompileConfig> = {
    'javascript': {
      command: 'node',
      args: [fileName]
    },
    'typescript': {
      command: isWindows ? 'cmd' : 'sh',
      args: isWindows ? ['/c', `npx ts-node "${fileName}"`] : ['-c', `npx ts-node "${fileName}"`]
    },
    'python': {
      command: 'python',
      args: [fileName]
    },
    'java': {
      command: isWindows ? 'cmd' : 'sh',
      args: isWindows 
        ? ['/c', `javac "${fileName}" && java "${baseName}"`]
        : ['-c', `javac "${fileName}" && java "${baseName}"`]
    },
    'cpp': {
      command: isWindows ? 'cmd' : 'sh',
      args: isWindows 
        ? ['/c', `g++ "${fileName}" -o "${baseName}.exe" && "${baseName}.exe"`]
        : ['-c', `g++ "${fileName}" -o "${baseName}" && ./"${baseName}"`]
    }
  };
  
  return configs[language] || null;
}

// ✅ NEW: Helper function to detect code execution commands
function isCodeExecutionCommand(command: string): boolean {
  const codeCommands = [
    /^node\s+.*\.js$/,
    /^python\s+.*\.py$/,
    /^python3\s+.*\.py$/,
    /^java\s+\w+$/,
    /^javac\s+.*\.java$/,
    /^g\+\+\s+.*\.cpp/,
    /^gcc\s+.*\.c/,
    /^npx\s+ts-node\s+.*\.ts$/
  ];
  
  return codeCommands.some(regex => regex.test(command.trim()));
}

// ✅ ENHANCED: Terminal namespace with OUTPUT PANEL REDIRECTION
const terminalNamespace = io.of('/term');
terminalNamespace.on('connection', (socket: Socket) => {
  console.log('Terminal client connected:', socket.id);
  
  socket.emit('terminal-ready', {
    message: '🚀 Terminal Manager Ready!',
    availableTypes: ['cmd', 'shell', 'powershell']
  });
  
  socket.emit('data', '$ Welcome to Multi-Terminal! Code outputs go to Output Panel.\r\n$ ');

  socket.on('create-terminal', (data: TerminalCreateData) => {
    const { type, sessionId } = data;
    console.log(`🆕 Creating ${type} terminal with session ID: ${sessionId}`);
    
    const session: TerminalSession = {
      id: sessionId,
      type,
      workingDirectory: WORKSPACE_ROOT,
      isActive: true
    };
    
    activeTerminals.set(sessionId, session);
    
    const welcomeMessages: Record<string, string> = {
      cmd: `Microsoft Windows [Version 10.0.22000.1]\r\n${WORKSPACE_ROOT}> `,
      shell: `$ Welcome to Bash Shell! Code outputs go to Output Panel.\r\n$ `,
      powershell: `PowerShell 7.3.4\r\nPS ${WORKSPACE_ROOT}> `
    };
    
    socket.emit('terminal-created', {
      sessionId,
      type,
      message: welcomeMessages[type]
    });
  });

  socket.on('execute-command', async (data: TerminalExecuteData) => {
    const { sessionId, command } = data;
    const session: TerminalSession | undefined = activeTerminals.get(sessionId);
    
    if (!session) {
      socket.emit('terminal-error', { sessionId, error: 'Terminal session not found' });
      return;
    }

    const trimmedCommand: string = command.trim();
    
    if (!trimmedCommand) {
      const prompts: Record<string, string> = {
        cmd: `${session.workingDirectory}> `,
        shell: '$ ',
        powershell: `PS ${session.workingDirectory}> `
      };
      socket.emit('terminal-output', { sessionId: session.id, data: prompts[session.type] });
      return;
    }

    // Handle CD command with persistent directory change
    if (trimmedCommand.startsWith('cd ')) {
      const targetDir = trimmedCommand.substring(3).trim();
      
      try {
        let newPath: string;
        
        if (targetDir === '' || targetDir === '~') {
          newPath = WORKSPACE_ROOT;
        } else if (targetDir === '..') {
          newPath = path.dirname(session.workingDirectory);
          if (!newPath.startsWith(WORKSPACE_ROOT)) {
            newPath = WORKSPACE_ROOT;
          }
        } else if (path.isAbsolute(targetDir)) {
          newPath = targetDir;
        } else {
          newPath = path.resolve(session.workingDirectory, targetDir);
        }
        
        if (!newPath.startsWith(WORKSPACE_ROOT)) {
          socket.emit('terminal-output', { 
            sessionId, 
            data: `\r\n❌ Access denied: Cannot navigate outside workspace\r\n$ ` 
          });
          return;
        }
        
        const stat = await fs.stat(newPath);
        if (stat.isDirectory()) {
          session.workingDirectory = newPath;
          activeTerminals.set(sessionId, session);
          
          const prompts: Record<string, string> = {
            cmd: `\r\n${newPath}> `,
            shell: `\r\n$ `,
            powershell: `\r\nPS ${newPath}> `
          };
          
          socket.emit('terminal-output', { 
            sessionId, 
            data: prompts[session.type] 
          });
          
          console.log(`📁 Terminal ${sessionId} changed directory to: ${path.relative(WORKSPACE_ROOT, newPath) || '.'}`);
          return;
        } else {
          socket.emit('terminal-output', { 
            sessionId, 
            data: `\r\n❌ cd: '${targetDir}' is not a directory\r\n$ ` 
          });
          return;
        }
        
      } catch (error: unknown) {
        const errorMsgs: Record<string, string> = {
          cmd: `\r\n❌ The system cannot find the path specified.\r\n${session.workingDirectory}> `,
          shell: `\r\n❌ bash: cd: ${targetDir}: No such file or directory\r\n$ `,
          powershell: `\r\n❌ Set-Location: Cannot find path '${targetDir}'\r\nPS ${session.workingDirectory}> `
        };
        
        socket.emit('terminal-output', { 
          sessionId, 
          data: errorMsgs[session.type] 
        });
        return;
      }
    }

    if (trimmedCommand === 'pwd') {
      socket.emit('terminal-output', { 
        sessionId, 
        data: `\r\n${session.workingDirectory}\r\n$ ` 
      });
      return;
    }

    if (trimmedCommand === 'ls' || trimmedCommand === 'dir') {
      try {
        const items = await fs.readdir(session.workingDirectory, { withFileTypes: true });
        let output: string = '\r\n';
        
        for (const item of items) {
          if (session.type === 'cmd') {
            const date = new Date().toLocaleDateString();
            const time = new Date().toLocaleTimeString();
            if (item.isDirectory()) {
              output += `${date}  ${time}    <DIR>          ${item.name}\r\n`;
            } else {
              output += `${date}  ${time}                   ${item.name}\r\n`;
            }
          } else {
            if (item.isDirectory()) {
              output += `\x1b[34m${item.name}/\x1b[0m  `;
            } else {
              output += `${item.name}  `;
            }
          }
        }
        
        const prompts: Record<string, string> = {
          cmd: `\r\n${session.workingDirectory}> `,
          shell: '\r\n$ ',
          powershell: `\r\nPS ${session.workingDirectory}> `
        };
        
        output += prompts[session.type];
        socket.emit('terminal-output', { sessionId, data: output });
        return;
      } catch (error: unknown) {
        socket.emit('terminal-output', { 
          sessionId, 
          data: '\r\nls: cannot access directory\r\n$ ' 
        });
        return;
      }
    }

    if (trimmedCommand === 'clear' || trimmedCommand === 'cls') {
      socket.emit('terminal-output', { sessionId, data: '\x1b[2J\x1b[H' });
      const prompts: Record<string, string> = {
        cmd: `${session.workingDirectory}> `,
        shell: '$ ',
        powershell: `PS ${session.workingDirectory}> `
      };
      socket.emit('terminal-output', { sessionId, data: prompts[session.type] });
      return;
    }

    // ✅ NEW: Check if this is a code execution command
    if (isCodeExecutionCommand(trimmedCommand)) {
      console.log(`🎯 Code execution command detected: ${trimmedCommand}`);
      
      // Show command acknowledgment in terminal
      socket.emit('terminal-output', { 
        sessionId, 
        data: `\r\n🚀 Executing: ${trimmedCommand}\r\n📊 Output redirected to Output Panel...\r\n` 
      });

      try {
        const cmd: string = session.type === 'cmd' ? 'cmd' : 'sh';
        const args: string[] = session.type === 'cmd' ? ['/c', command] : ['-c', command];

        const childProcess: ChildProcess = spawn(cmd, args, {
          cwd: session.workingDirectory,
          stdio: ['pipe', 'pipe', 'pipe'],
          shell: true,
          env: process.env
        });

        let outputPanelContent = '';
        let hasOutput = false;

        // ✅ Capture stdout for output panel
        childProcess.stdout?.on('data', (data: Buffer) => {
          const chunk: string = data.toString('utf8');
          outputPanelContent += chunk;
          hasOutput = true;
        });

        // ✅ Capture stderr for output panel
        childProcess.stderr?.on('data', (data: Buffer) => {
          const chunk: string = data.toString('utf8');
          outputPanelContent += chunk;
          hasOutput = true;
        });

        // ✅ Send to output panel when process completes
        childProcess.on('close', (code: number | null) => {
          const prompts: Record<string, string> = {
            cmd: `\r\n${session.workingDirectory}> `,
            shell: '\r\n$ ',
            powershell: `\r\nPS ${session.workingDirectory}> `
          };
          
          // Show completion in terminal
          const completionMsg = code === 0 
            ? '✅ Command completed - check Output Panel\r\n' 
            : `❌ Command failed with exit code ${code} - check Output Panel\r\n`;
          
          socket.emit('terminal-output', { 
            sessionId, 
            data: completionMsg + prompts[session.type] 
          });

          // ✅ NEW: Send output to Output Panel
          const finalOutput = `🖥️ Terminal Command: ${trimmedCommand}\n` +
                              `📁 Directory: ${path.relative(WORKSPACE_ROOT, session.workingDirectory) || '.'}\n` +
                              `\n${'─'.repeat(50)}\n\n` +
                              (hasOutput ? outputPanelContent : 'No output generated') +
                              `\n\n${'─'.repeat(50)}\n` +
                              (code === 0 ? '✅ Command completed successfully' : `❌ Command failed with exit code ${code}`);
          
          // Emit to output panel
          socket.emit('terminal-code-output', {
            command: trimmedCommand,
            output: finalOutput,
            exitCode: code,
            isSuccess: code === 0,
            source: 'terminal',
            directory: session.workingDirectory
          });
        });

        childProcess.on('error', (error: Error) => {
          const errorMsg = `\r\n❌ Command failed: ${error.message}\r\n$ `;
          socket.emit('terminal-output', { sessionId, data: errorMsg });
          
          // Send error to output panel
          const errorOutput = `🖥️ Terminal Command: ${trimmedCommand}\n` +
                              `📁 Directory: ${path.relative(WORKSPACE_ROOT, session.workingDirectory) || '.'}\n` +
                              `\n${'─'.repeat(50)}\n\n` +
                              `❌ Error: ${error.message}\n` +
                              `\n${'─'.repeat(50)}\n` +
                              `❌ Command execution failed`;
          
          socket.emit('terminal-code-output', {
            command: trimmedCommand,
            output: errorOutput,
            exitCode: -1,
            isSuccess: false,
            source: 'terminal',
            directory: session.workingDirectory
          });
        });

      } catch (error: unknown) {
        const errorMessage = error instanceof Error ? error.message : 'Unknown error';
        socket.emit('terminal-output', { sessionId, data: `\r\n❌ Error: ${errorMessage}\r\n$ ` });
      }
      
      return; // Don't execute the general command handler for code commands
    }

    // ✅ Execute non-code commands normally (show output in terminal)
    try {
      const cmd: string = session.type === 'cmd' ? 'cmd' : 'sh';
      const args: string[] = session.type === 'cmd' ? ['/c', command] : ['-c', command];

      const childProcess: ChildProcess = spawn(cmd, args, {
        cwd: session.workingDirectory,
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: true,
        env: process.env
      });

      childProcess.stdout?.on('data', (data: Buffer) => {
        const chunk: string = data.toString('utf8');
        socket.emit('terminal-output', { sessionId, data: chunk });
      });

      childProcess.stderr?.on('data', (data: Buffer) => {
        const chunk: string = data.toString('utf8');
        socket.emit('terminal-output', { sessionId, data: chunk });
      });

      childProcess.on('close', (code: number | null) => {
        const prompts: Record<string, string> = {
          cmd: `\r\n${session.workingDirectory}> `,
          shell: '\r\n$ ',
          powershell: `\r\nPS ${session.workingDirectory}> `
        };
        socket.emit('terminal-output', { sessionId, data: prompts[session.type] });
      });
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error';
      socket.emit('terminal-output', { sessionId, data: `\r\n❌ Error: ${errorMessage}\r\n$ ` });
    }
  });

  socket.on('close-terminal', (sessionId: string) => {
    const session: TerminalSession | undefined = activeTerminals.get(sessionId);
    if (session && session.process) {
      session.process.kill();
    }
    activeTerminals.delete(sessionId);
    console.log(`🗑️ Terminal session ${sessionId} closed`);
  });

  socket.on('disconnect', (reason: string) => {
    for (const [sessionId, session] of activeTerminals.entries()) {
      if (session.process) {
        session.process.kill();
      }
      activeTerminals.delete(sessionId);
    }
    console.log('Terminal client disconnected:', socket.id, reason);
  });
});

// Error handling
httpServer.on('error', (error: Error) => {
  console.error('Server error:', error.message, error.stack);
});

process.on('uncaughtException', (error: Error) => {
  console.error('Uncaught exception:', error.message, error.stack);
  process.exit(1);
});

process.on('unhandledRejection', (reason: any) => {
  console.error('Unhandled rejection:', reason);
});

process.on('SIGINT', async () => {
  console.log('🛑 Server shutting down...');
  
  for (const [sessionId, session] of activeTerminals.entries()) {
    if (session.process) {
      session.process.kill();
    }
    activeTerminals.delete(sessionId);
  }
  
  if (fsWatcher) {
    fsWatcher.close();
    console.log('✅ File watcher closed');
  }
  
  console.log('✅ Server shutdown complete');
  process.exit(0);
});

// Start server
const PORT: number = parseInt(process.env.PORT || '3001', 10);

ensureWorkspace().then(() => {
  initializeFileWatcher();
  
  httpServer.listen(PORT, () => {
    console.log(`✅ Server listening on http://localhost:${PORT}`);
    console.log(`🖥️ Multi-terminal support ready`);
    console.log(`🎨 CSS support enabled`);
    console.log(`📁 CD command fixed - directory navigation works!`);
    console.log(`🎯 Terminal output redirected to Output Panel for code commands`);
    console.log(`✅ Socket.IO namespaces: /term, /fs, /compile`);
    console.log(`✅ Workspace directory: ${WORKSPACE_ROOT}`);
  });
}).catch((error: Error) => {
  console.error('Failed to initialize workspace:', error.message);
  process.exit(1);
});
