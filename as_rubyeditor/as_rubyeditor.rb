# =========================
# Main file for Ruby Code Editor
#
# by Alexander Schreyer, www.alexschreyer.net, mail@alexschreyer.net
# =========================


require 'sketchup'
require 'json'
require 'stringio'


# =========================


module AS_Extensions

  module AS_RubyEditor

    @extversion ||= '5.0'
    @exttitle   ||= 'Ruby Code Editor'
    @extname    ||= 'as_rubyeditor'
    @extdir     ||= File.expand_path('..', __dir__.dup)
    @extdir.force_encoding('UTF-8') if @extdir.respond_to?(:force_encoding)

    @base_dir = __dir__.dup
    @base_dir.force_encoding('UTF-8') if @base_dir.respond_to?(:force_encoding)

    @active_html_dialog = nil
    @help_dialog = nil
    @has_unsaved_changes = false
    @snip_dir = nil

    @default_settings_hash = {
      'ui_theme'            => 'auto',
      'editor_theme'        => 'eclipse',
      'font_size'           => 9,
      'indent_size'         => 2,
      'indent_with_tabs'    => false,
      'smart_indent'        => false,
      'line_numbers'        => true,
      'line_wrapping'       => true,
      'active_line'         => true,
      'match_brackets'      => true,
      'auto_close_brackets' => true,
      'code_folding'        => true,
      'trailing_space'      => false,
      'highlight_matches'   => true,
      'save_backup'         => true,
      'single_undo'         => true,
      'show_console'        => true,
      'load_path_1'         => '',
      'load_path_2'         => '',
      'last_file'           => '',
      'mru'                 => '[]'
    }


    # =========================
    # Settings & Path Helpers
    # =========================


    # Returns the user's home directory with fallback to the extension directory.
    def self.user_directory
      ENV['USERPROFILE'] || ENV['HOME'] || @base_dir
    end # self.user_directory


    # Resolves the working directory for file open/save dialogs.
    def self.working_directory
      if @snip_dir && File.directory?(@snip_dir)
        return @snip_dir
      end

      last_file = Sketchup.read_default(@extname, 'last_file', '')
      if last_file && !last_file.empty?
        dir = File.dirname(last_file)
        if File.directory?(dir)
          @snip_dir = dir
          return @snip_dir
        end
      end

      @snip_dir = self.user_directory
    end # self.working_directory


    # Reads all persisted settings using Sketchup.read_default with safe defaults.
    def self.read_settings
      settings = {}
      @default_settings_hash.each do |key, default_val|
        val = Sketchup.read_default(@extname, key, default_val)
        settings[key] = val.nil? ? default_val : val
      end
      settings
    end # self.read_settings


    # Reads the MRU file path list, migrating legacy entries if needed.
    def self.read_mru
      raw = Sketchup.read_default(@extname, 'mru', nil)
      mru = []

      if raw.is_a?(String) && !raw.empty?
        begin
          parsed = JSON.parse(raw)
          mru = parsed.select { |p| p.is_a?(String) && !p.empty? } if parsed.is_a?(Array)
        rescue JSON::ParserError
          mru = []
        end
      elsif raw.nil?
        # Migrate legacy MRU entries from v4.x if present
        (1..5).each do |i|
          legacy = Sketchup.read_default('as_RubyCodeEditor', "mru#{i}", '')
          mru << legacy if legacy.is_a?(String) && !legacy.empty?
        end
        Sketchup.write_default(@extname, 'mru', JSON.generate(mru)) unless mru.empty?
      end

      mru.first(5)
    end # self.read_mru


    # Adds a file path to the top of the MRU list and persists it.
    def self.update_mru(file)
      normalized = file.tr('\\', '/')
      mru = self.read_mru
      mru.delete(normalized)
      mru.unshift(normalized)
      mru = mru.first(5)
      Sketchup.write_default(@extname, 'mru', JSON.generate(mru))
      Sketchup.write_default(@extname, 'last_file', normalized)
      mru
    end # self.update_mru


    # Resets all extension settings back to @default_settings_hash after confirmation.
    def self.reset_settings
      answer = UI.messagebox(
        "Reset all #{@exttitle} settings to their defaults?",
        MB_YESNO
      )
      return unless answer == IDYES

      @default_settings_hash.each do |key, default_val|
        Sketchup.write_default(@extname, key, default_val)
      end
      @snip_dir = nil

      if @active_html_dialog && @active_html_dialog.visible?
        settings = self.read_settings
        mru = self.read_mru
        @active_html_dialog.execute_script(
          "rceApplySettings(#{JSON.generate(settings)}, #{JSON.generate(mru)})"
        )
        @active_html_dialog.execute_script(
          "addResults(#{'Settings reset to defaults.'.dump}, 'info')"
        )
      end

      Sketchup.status_text = "#{@exttitle} | Settings reset to defaults"
    end # self.reset_settings


    # Reads a text file and guarantees valid UTF-8 output (transcoding Windows-1252 if needed).
    def self.read_text_file(path)
      return '' unless path && File.exist?(path)

      raw = File.binread(path)
      utf8 = raw.dup.force_encoding('UTF-8')
      return utf8 if utf8.valid_encoding?

      raw.force_encoding('Windows-1252').encode('UTF-8', invalid: :replace, undef: :replace, replace: '?')
    rescue StandardError
      ''
    end # self.read_text_file


    # Reads the default template code file.
    def self.default_template_code
      template_path = File.join(@base_dir, 'templates', 'default.rb')
      self.read_text_file(template_path)
    end # self.default_template_code


    # Reads the full license text from license.txt.
    def self.license_text
      license_path = File.join(@base_dir, 'license.txt')
      self.read_text_file(license_path)
    end # self.license_text


    # =========================
    # Help & External Dialogs
    # =========================


    # Opens a URL inside an internal HtmlDialog window.
    def self.show_url(title, url)
      if @help_dialog && @help_dialog.visible?
        @help_dialog.set_url(url)
        @help_dialog.bring_to_front
        return
      end

      @help_dialog = UI::HtmlDialog.new(
        dialog_title: title,
        preferences_key: title.gsub(/\s+/, '_'),
        scrollable: true,
        resizable: true,
        width: 1000,
        height: 680,
        style: UI::HtmlDialog::STYLE_DIALOG
      )
      @help_dialog.set_on_closed { @help_dialog = nil }
      @help_dialog.set_url(url)
      @help_dialog.show
      @help_dialog.center
    end # self.show_url


    # =========================
    # Editor Dialog & Callbacks
    # =========================


    # Opens the Ruby Code Editor HtmlDialog or brings the existing window to front.
    def self.show_editor
      if @active_html_dialog && @active_html_dialog.visible?
        @active_html_dialog.bring_to_front
        return
      end

      @has_unsaved_changes = false

      dlg = UI::HtmlDialog.new(
        dialog_title: @exttitle,
        preferences_key: @extname,
        scrollable: false,
        resizable: true,
        width: 980,
        height: 700,
        min_width: 600,
        min_height: 460,
        style: UI::HtmlDialog::STYLE_DIALOG
      )
      @active_html_dialog = dlg

      ui_loc = File.join(@base_dir, 'ui.html')
      dlg.set_file(ui_loc)

      # Prevent accidental close when tabs have unsaved changes
      dlg.set_can_close do
        if @has_unsaved_changes
          answer = UI.messagebox(
            'You have unsaved changes in one or more tabs. Close anyway?',
            MB_YESNO
          )
          answer == IDYES
        else
          true
        end
      end

      dlg.set_on_closed do
        @active_html_dialog = nil
        @has_unsaved_changes = false
        Sketchup.status_text = "#{@exttitle} | Closed"
      end

      self.register_callbacks(dlg)

      dlg.show
      dlg.center
      Sketchup.status_text = "#{@exttitle} | Ready"
    end # self.show_editor


    # Attaches all HtmlDialog action callbacks.
    def self.register_callbacks(dlg)
      # Initialize editor UI with version, settings, MRU, and default template code
      dlg.add_action_callback('init') do |_ctx|
        payload = {
          version: @extversion,
          settings: self.read_settings,
          mru: self.read_mru,
          defaultCode: self.default_template_code,
          licenseText: self.license_text
        }
        dlg.execute_script("rceInit(#{JSON.generate(payload)})")
      end # init

      # Load a file into a tab (open dialog, default template, or specific path)
      dlg.add_action_callback('load') do |_ctx, tab_id, target|
        file = case target
               when 'dialog', nil, ''
                 UI.openpanel(
                   'Open File',
                   self.working_directory,
                   'Ruby Files|*.rb|Web Files|*.html;*.htm;*.css;*.js;*.xml|All Files|*.*||'
                 )
               when 'default'
                 File.join(@base_dir, 'templates', 'default.rb')
               else
                 target.to_s
               end

        next if file.nil? || file.empty?

        unless File.exist?(file)
          UI.messagebox("Cannot load #{File.basename(file)}. This file does not exist.")
          next
        end

        begin
          file = file.tr('\\', '/')
          @snip_dir = File.dirname(file)
          Dir.chdir(@snip_dir)

          text = self.read_text_file(file)
          name = File.basename(file)
          mru = (target == 'default') ? self.read_mru : self.update_mru(file)

          payload = {
            tabId: tab_id,
            code: text,
            name: name,
            filepath: file,
            mru: mru
          }
          dlg.execute_script("rceFileLoaded(#{JSON.generate(payload)})")
          Sketchup.status_text = "#{@exttitle} | Loaded #{name}"
        rescue StandardError => e
          UI.messagebox("Cannot open #{File.basename(file)}.\n\nError: #{e.message}")
        end
      end # load

      # Save or Save As for the specified tab
      dlg.add_action_callback('save') do |_ctx, tab_id, code, filename, filepath, save_backup, save_as|
        use_save_panel = save_as || filepath.nil? || filepath.to_s.empty?
        current_name = (filename && !filename.to_s.empty?) ? filename.to_s : 'untitled.rb'

        file = if use_save_panel
                 UI.savepanel('Save File', self.working_directory, current_name)
               else
                 filepath.to_s
               end

        next if file.nil? || file.empty?

        begin
          file = file.tr('\\', '/')
          @snip_dir = File.dirname(file)
          Dir.chdir(@snip_dir)

          file = "#{file}.rb" if File.extname(file).empty?
          name = File.basename(file)

          normalized_code = code.to_s.gsub(/\r\n/, "\n")

          # Create backup before overwriting when enabled
          if save_backup && File.exist?(file)
            old_content = File.read(file, encoding: 'UTF-8')
            File.open("#{file}.bak", 'w:UTF-8') { |f| f.write(old_content) }
          end

          File.open(file, 'w:UTF-8') { |f| f.write(normalized_code) }

          mru = self.update_mru(file)
          payload = {
            tabId: tab_id,
            name: name,
            filepath: file,
            mru: mru
          }
          dlg.execute_script("rceFileSaved(#{JSON.generate(payload)})")
          Sketchup.status_text = "#{@exttitle} | Saved #{name}"
        rescue StandardError => e
          UI.messagebox("Cannot save #{File.basename(file)}.\n\nError: #{e.message}")
        end
      end # save

      # Execute Ruby code from the active tab under TOPLEVEL_BINDING
      dlg.add_action_callback('exec') do |_ctx, code, single_undo, lp1, lp2, filename|
        Sketchup.status_text = "#{@exttitle} | Running code..."

        [lp1, lp2].each do |raw_path|
          path = raw_path.to_s.strip
          next if path.empty?

          expanded = File.expand_path(path)
          $LOAD_PATH << expanded unless $LOAD_PATH.include?(expanded)
        end

        source = code.to_s.strip
        source.force_encoding('UTF-8') if source.respond_to?(:force_encoding)
        eval_name = (filename && !filename.to_s.empty?) ? filename.to_s : '(ruby_code_editor)'

        model = Sketchup.active_model
        use_undo = (single_undo == true || single_undo == 'true') && !model.nil?

        prev_stdout = $stdout
        prev_stderr = $stderr
        captured_out = StringIO.new
        captured_err = StringIO.new

        result_payload = { ok: true, output: '', stderr: '', result: '' }

        begin
          model.start_operation('Ruby Code Editor Run', true) if use_undo
          $stdout = captured_out
          $stderr = captured_err

          eval_result = eval(source, TOPLEVEL_BINDING, eval_name, 1)

          model.commit_operation if use_undo
          result_payload[:result] = eval_result.nil? ? 'nil' : eval_result.inspect
        rescue ScriptError, StandardError => e
          model.abort_operation if use_undo
          line_num = self.extract_error_line(e, eval_name)
          line_info = line_num ? " (Line #{line_num})" : ''
          result_payload[:ok] = false
          result_payload[:error] = "#{e.class}: #{e.message}#{line_info}"
        ensure
          $stdout = prev_stdout
          $stderr = prev_stderr
          result_payload[:output] = self.safe_utf8(captured_out.string)
          result_payload[:stderr] = self.safe_utf8(captured_err.string)
          result_payload[:result] = self.safe_utf8(result_payload[:result]) if result_payload[:result]
          result_payload[:error] = self.safe_utf8(result_payload[:error]) if result_payload[:error]

          # Mirror output to SketchUp's native Ruby Console safely
          begin
            $stdout.write(result_payload[:output]) unless result_payload[:output].empty?
            $stderr.write(result_payload[:stderr]) unless result_payload[:stderr].empty?
            if result_payload[:ok]
              $stdout.write("=> #{result_payload[:result]}\n")
            else
              $stdout.write("Error: #{result_payload[:error]}\n")
            end
          rescue StandardError
            # Never allow native console mirroring to block HtmlDialog feedback
          end

          dlg.execute_script("rceExecDone(#{JSON.generate(result_payload)})")
          Sketchup.status_text = "#{@exttitle} | Done running code"
        end
      end # exec

      # Run (load) an external .rb file directly from disk
      dlg.add_action_callback('exec_load') do |_ctx|
        file = UI.openpanel(
          'Select a Ruby file to run (load)',
          self.working_directory,
          'Ruby Files|*.rb|All Files|*.*||'
        )
        next if file.nil? || file.empty?

        normalized = file.tr('\\', '/')
        model = Sketchup.active_model
        prev_stdout = $stdout
        prev_stderr = $stderr
        captured_out = StringIO.new
        captured_err = StringIO.new
        started = false
        payload = { ok: true, output: '', stderr: '', result: '' }

        begin
          unless File.extname(normalized).casecmp('.rb').zero?
            raise ArgumentError, 'Selected file is not a Ruby (.rb) file.'
          end

          if model
            model.start_operation('Ruby Code Editor File Run', true)
            started = true
          end

          dir = File.expand_path(File.dirname(normalized))
          $LOAD_PATH << dir unless $LOAD_PATH.include?(dir)

          $stdout = captured_out
          $stderr = captured_err
          load(normalized)

          model.commit_operation if started
          payload[:result] = "Loaded #{File.basename(normalized)}"
        rescue ScriptError, StandardError => e
          model.abort_operation if started
          payload[:ok] = false
          payload[:error] = "#{e.class}: #{e.message}"
        ensure
          $stdout = prev_stdout
          $stderr = prev_stderr
          payload[:output] = self.safe_utf8(captured_out.string)
          payload[:stderr] = self.safe_utf8(captured_err.string)
          payload[:result] = self.safe_utf8(payload[:result]) if payload[:result]
          payload[:error] = self.safe_utf8(payload[:error]) if payload[:error]
          dlg.execute_script("rceExecDone(#{JSON.generate(payload)})")
          Sketchup.status_text = "#{@exttitle} | Done running file"
        end
      end # exec_load

      # Undo last SketchUp operation
      dlg.add_action_callback('undo') do |_ctx|
        Sketchup.undo
        dlg.execute_script("addResults(#{'Last SketchUp step undone.'.dump}, 'info')")
        Sketchup.status_text = "#{@exttitle} | Last step undone"
      end # undo

      # Explore properties of current SketchUp selection
      dlg.add_action_callback('sel_explore') do |_ctx|
        model = Sketchup.active_model
        unless model
          dlg.execute_script("addResults(#{'No active SketchUp model.'.dump}, 'error')")
          next
        end

        sel = model.selection
        lines = []
        lines << "#{sel.length} #{sel.length == 1 ? 'entity' : 'entities'} selected:"
        sel.each_with_index do |e, idx|
          size = e.bounds.max - e.bounds.min
          lines << "--- [#{idx + 1}] #{e} ---"
          lines << "  Type:          #{e.typename}"
          lines << "  Entity ID:     #{e.entityID}"
          lines << "  Persistent ID: #{e.persistent_id}"
          lines << "  Layer/Tag:     #{e.layer.name}"
          lines << "  Center:        #{e.bounds.center}"
          lines << "  Size:          #{size}"
          lines << "  Definition:    #{e.definition.name}" if e.is_a?(Sketchup::ComponentInstance)
          lines << "  Parent:        #{e.parent}"
        end

        dlg.execute_script("addResults(#{lines.join("\n").dump}, 'info', true)")
      end # sel_explore

      # Explore attribute dictionaries of current SketchUp selection
      dlg.add_action_callback('att_explore') do |_ctx|
        model = Sketchup.active_model
        unless model
          dlg.execute_script("addResults(#{'No active SketchUp model.'.dump}, 'error')")
          next
        end

        sel = model.selection
        lines = []
        lines << "#{sel.length} #{sel.length == 1 ? 'entity' : 'entities'} selected:"
        sel.each_with_index do |e, idx|
          lines << "--- [#{idx + 1}] #{e} (ID: #{e.entityID}, PID: #{e.persistent_id}) ---"
          if e.attribute_dictionaries
            lines << '  Entity Attributes:'
            e.attribute_dictionaries.each do |dic|
              lines << "    [#{dic.name}]"
              dic.each { |key, value| lines << "      #{key} = #{value.inspect}" }
            end
          else
            lines << '  No entity attributes defined.'
          end

          if e.is_a?(Sketchup::ComponentInstance) && e.definition.attribute_dictionaries
            lines << '  Definition Attributes:'
            e.definition.attribute_dictionaries.each do |dic|
              lines << "    [#{dic.name}]"
              dic.each { |key, value| lines << "      #{key} = #{value.inspect}" }
            end
          end
        end

        dlg.execute_script("addResults(#{lines.join("\n").dump}, 'info', true)")
      end # att_explore

      # Insert persistent IDs of selected entities at cursor
      dlg.add_action_callback('insert_ref') do |_ctx|
        model = Sketchup.active_model
        next unless model

        ids = model.selection.map(&:persistent_id)
        dlg.execute_script("rceInsertText(#{ids.inspect.dump})")
      end # insert_ref

      # Open SketchUp's native Ruby Console
      dlg.add_action_callback('show_console') do |_ctx|
        Sketchup.send_action('showRubyPanel:')
      end # show_console

      # Open the Plugins/Extensions folder containing this extension
      dlg.add_action_callback('plugin_folder') do |_ctx|
        UI.openURL("file:///#{@extdir}")
      end # plugin_folder

      # Persist a preference change to Sketchup.write_default
      dlg.add_action_callback('save_setting') do |_ctx, key, value|
        if @default_settings_hash.key?(key.to_s)
          Sketchup.write_default(@extname, key.to_s, value)
        end
      end # save_setting

      # Reset all settings via confirmation prompt
      dlg.add_action_callback('reset_settings') do |_ctx|
        self.reset_settings
      end # reset_settings

      # Track dirty state for native window close check
      dlg.add_action_callback('set_dirty') do |_ctx, dirty|
        @has_unsaved_changes = (dirty == true || dirty == 'true')
      end # set_dirty

      # Close dialog cleanly from menu/shortcut
      dlg.add_action_callback('quit') do |_ctx, force|
        @has_unsaved_changes = false if force == true || force == 'true'
        dlg.close
      end # quit

      # Open Help documentation inside HtmlDialog
      dlg.add_action_callback('help') do |_ctx|
        self.show_url(
          "#{@exttitle} - Help",
          'https://alexschreyer.net/projects/sketchup-ruby-code-editor/'
        )
      end # help

      # Open SketchUp Ruby API Documentation inside HtmlDialog
      dlg.add_action_callback('api_docs') do |_ctx|
        self.show_url(
          "#{@exttitle} - SketchUp API Documentation",
          'https://ruby.sketchup.com/'
        )
      end # api_docs

      # Open Support page in default external browser
      dlg.add_action_callback('support') do |_ctx|
        UI.openURL('https://alexschreyer.net/support')
      end # support
    end # self.register_callbacks


    # Safely converts any string to valid UTF-8 for JSON serialization.
    def self.safe_utf8(value)
      str = value.to_s
      return str unless str.respond_to?(:encode)

      str.encode('UTF-8', invalid: :replace, undef: :replace, replace: '?')
    rescue StandardError
      str.dup.force_encoding('UTF-8')
    end # self.safe_utf8


    # Extracts the failing line number from an exception backtrace matching eval_name.
    def self.extract_error_line(error, eval_name)
      return nil unless error.backtrace

      match_frame = error.backtrace.find { |frame| frame.start_with?(eval_name) } ||
                    error.backtrace.first
      return nil unless match_frame

      parts = match_frame.split(':')
      line = parts[1].to_i
      line.positive? ? line : nil
    end # self.extract_error_line


    # =========================
    # Menus & Toolbar
    # =========================


    unless file_loaded?(__FILE__)

      menu = UI.menu('Plugins').add_submenu(@exttitle)
      menu.add_item(@exttitle) { self.show_editor }
      menu.add_separator
      menu.add_item('Help') do
        self.show_url(
          "#{@exttitle} - Help",
          'https://alexschreyer.net/projects/sketchup-ruby-code-editor/'
        )
      end
      menu.add_item('Support this Extension') do
        UI.openURL('https://alexschreyer.net/support')
      end
      menu.add_item('Reset Extension Settings') { self.reset_settings }

      toolbar = UI::Toolbar.new(@exttitle)
      cmd = UI::Command.new(@exttitle) { self.show_editor }
      icon_ext = RUBY_PLATFORM =~ /darwin/ ? 'pdf' : 'svg'
      icon_path = File.join(@base_dir, 'img', "tb_rubyeditor.#{icon_ext}")
      cmd.small_icon = icon_path
      cmd.large_icon = icon_path
      cmd.tooltip = @exttitle
      cmd.status_bar_text = 'Edit and run Ruby scripts in SketchUp'
      cmd.menu_text = @exttitle
      toolbar.add_item(cmd)
      toolbar.get_last_state == TB_NEVER_SHOWN ? toolbar.show : toolbar.restore

      file_loaded(__FILE__)

    end # unless file_loaded?


  end # module AS_RubyEditor

end # module AS_Extensions


# =========================
