// They Drown - desktop launcher
// Starts the game server if it is not already running, then opens the browser.
// Build: see build-launcher.ps1 (csc.exe, .NET Framework 4).
using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Threading;

static class Launcher
{
    const int Port = 8901;
    const string Url = "http://localhost:8901";

    // Where the game folder lives when this exe sits outside the repo (e.g. on the Desktop).
    static readonly string[] FallbackGameDirs = new string[]
    {
        @"C:\Users\louis\Documents\Strata\They Drown - V.01\game",
    };

    static string FindGameDir()
    {
        // 1) next to the exe (project root copy: <root>\game\server\server.js)
        string rel = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "game");
        if (File.Exists(Path.Combine(rel, "server", "server.js"))) return rel;
        // 2) known absolute locations
        foreach (string fb in FallbackGameDirs)
            if (File.Exists(Path.Combine(fb, "server", "server.js"))) return fb;
        return null;
    }

    static bool PortOpen()
    {
        try
        {
            using (TcpClient c = new TcpClient())
            {
                IAsyncResult ar = c.BeginConnect(IPAddress.Loopback, Port, null, null);
                bool ok = ar.AsyncWaitHandle.WaitOne(400);
                if (ok && c.Connected) { c.EndConnect(ar); return true; }
                return false;
            }
        }
        catch { return false; }
    }

    static void Main()
    {
        Console.Title = "They Drown";
        Console.WriteLine("THEY DROWN - launcher");
        Console.WriteLine();

        string gameDir = FindGameDir();
        if (gameDir == null)
        {
            Console.WriteLine("ERROR: could not find the game folder (game\\server\\server.js).");
            Console.WriteLine("Looked next to this launcher and in:");
            foreach (string fb in FallbackGameDirs) Console.WriteLine("  " + fb);
            Console.WriteLine();
            Console.WriteLine("Press any key to close.");
            try { Console.ReadKey(true); } catch { }
            return;
        }
        Console.WriteLine("Game folder: " + gameDir);

        if (PortOpen())
        {
            Console.WriteLine("Server already running.");
        }
        else
        {
            Console.WriteLine("Starting server...");
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = "cmd.exe";
                psi.Arguments = "/c node server\\server.js";
                psi.WorkingDirectory = gameDir;
                psi.WindowStyle = ProcessWindowStyle.Minimized;
                psi.UseShellExecute = true;
                Process.Start(psi);
            }
            catch (Exception e)
            {
                Console.WriteLine("ERROR starting the server: " + e.Message);
                Console.WriteLine("Is Node.js installed and on PATH?");
                Console.WriteLine("Press any key to close.");
                try { Console.ReadKey(true); } catch { }
                return;
            }

            bool up = false;
            for (int i = 0; i < 60; i++)
            {
                Thread.Sleep(500);
                if (PortOpen()) { up = true; break; }
            }
            if (!up)
            {
                Console.WriteLine("WARNING: server did not answer within 30s.");
                Console.WriteLine("Check the minimized \"they-drown-server\" window for errors.");
            }
            else
            {
                Console.WriteLine("Server is up.");
            }
        }

        Console.WriteLine("Opening " + Url);
        try { Process.Start(new ProcessStartInfo(Url) { UseShellExecute = true }); }
        catch (Exception e) { Console.WriteLine("Could not open the browser: " + e.Message); }

        Console.WriteLine();
        Console.WriteLine("The server keeps running in a minimized window.");
        Console.WriteLine("To stop it: game\\Stop-Server.bat");
        Console.WriteLine("Press any key to close this window.");
        try { Console.ReadKey(true); } catch { }
    }
}