<?php
/*
Plugin Name: Xpando Sync
Description: Sincronización de comandos de Xpando con la base de datos de WordPress (Actualización 3.0). Cada comando se guarda de forma independiente para mayor persistencia.
Version: 3.0
Author: Mauricio Marín / Empretics
License: GPL2
*/

if (!defined('ABSPATH')) {
    exit;
}

/**
 * Clase principal para gestionar la sincronización de Xpando
 */
class Xpando_Sync_Manager {

    private $table_name;

    public function __construct() {
        global $wpdb;
        $this->table_name = $wpdb->prefix . 'xpando_commands';

        // Hook de activación para crear la tabla
        register_activation_hook(__FILE__, array($this, 'create_table'));

        // Registrar rutas REST API
        add_action('rest_api_init', array($this, 'register_routes'));

        // Registrar menú de administración
        add_action('admin_menu', array($this, 'register_admin_menu'));

        // Soporte CORS para la extensión
        add_action('rest_api_init', array($this, 'handle_cors'), 15);

        // Autenticación reforzada (Desde el inicio)
        add_filter('determine_current_user', array($this, 'auth_from_extension'), 10);

        // Captura universal de tráfico para depuración
        add_action('rest_api_init', function() {
            if (isset($_SERVER['REQUEST_URI']) && strpos($_SERVER['REQUEST_URI'], 'xpando/v1') !== false) {
                $this->log_sync_attempt(-1, 'hit_api_detectado');
            }
        }, 5);

        // Bypassear el error de "Nonce missing" propio de la API REST
        add_filter('rest_cookie_check_errors', array($this, 'bypass_rest_nonce'), 100);
    }

    /**
     * Maneja los headers de CORS para permitir peticiones desde extensiones
     */
    /**
     * Permite que la API REST acepte cookies sin Nonce para Xpando
     */
    public function bypass_rest_nonce($result) {
        $is_xpando = isset($_SERVER['REQUEST_URI']) && strpos($_SERVER['REQUEST_URI'], 'xpando/v1') !== false;
        if ($is_xpando) {
            return true; // Forzamos que no haya errores de seguridad (Nonce) en nuestro territorio
        }
        return $result;
    }

    public function handle_cors() {
        // 1. Manejar pre-flight OPTIONS
        if (isset($_SERVER['REQUEST_METHOD']) && $_SERVER['REQUEST_METHOD'] == 'OPTIONS') {
            $origin = get_http_origin();
            if ($origin && (strpos($origin, 'chrome-extension://') === 0 || strpos($origin, 'moz-extension://') === 0)) {
                header('Access-Control-Allow-Origin: ' . $origin);
                header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
                header('Access-Control-Allow-Credentials: true');
                header('Access-Control-Allow-Headers: Authorization, Content-Type, X-WP-Nonce, X-Requested-With');
                status_header(200);
                exit;
            }
        }

        // 2. Headers para respuestas REST
        add_filter('rest_pre_serve_request', function($value) {
            $origin = get_http_origin();
            if ($origin && (strpos($origin, 'chrome-extension://') === 0 || strpos($origin, 'moz-extension://') === 0)) {
                header('Access-Control-Allow-Origin: ' . $origin);
                header('Access-Control-Allow-Credentials: true');
            }
            return $value;
        });
    }

    public function auth_from_extension($user_id) {
        if ($user_id > 0) return $user_id;

        $is_xpando = isset($_SERVER['REQUEST_URI']) && strpos($_SERVER['REQUEST_URI'], 'xpando/v1') !== false;
        if (!$is_xpando) return $user_id;

        foreach ($_COOKIE as $name => $value) {
            if (strpos($name, 'wordpress_logged_in_') === 0) {
                $validated_user_id = wp_validate_auth_cookie($value, 'logged_in');
                if ($validated_user_id) {
                    wp_set_current_user($validated_user_id);
                    // Solo logueamos si es una petición real de datos, para no saturar
                    if (strpos($_SERVER['REQUEST_URI'], 'test') === false) {
                        $this->log_sync_attempt($validated_user_id, 'sesion_activada');
                    }
                    return $validated_user_id;
                }
            }
        }
        return $user_id;
    }

    /**
     * Registra el menú de administración en el dashboard
     */
    public function register_admin_menu() {
        // Asegurar que la tabla existe al acceder al administrador (Auto-reparación)
        $this->create_table();

        add_menu_page(
            'Comandos Xpando',           // page_title
            'Xpando',                    // menu_title
            'manage_options',            // capability
            'xpando-commands',           // menu_slug
            array($this, 'render_admin_page'), // function
            plugins_url('icon16.png', __FILE__), // Ícono oficial desde el archivo
            30                           // position
        );
    }

    /**
     * Renderiza la página de administración para ver los comandos
     */
    public function render_admin_page() {
        global $wpdb;
        
        // 1. Manejo de Filtros y Paginación
        $selected_user = isset($_GET['user_filter']) ? intval($_GET['user_filter']) : 0;
        $paged = isset($_GET['paged']) ? max(1, intval($_GET['paged'])) : 1;
        $per_page = isset($_GET['per_page']) ? intval($_GET['per_page']) : 10;
        
        // Validar per_page para evitar valores extraños
        $allowed_per_page = array(10, 25, 50, 100, 500);
        if (!in_array($per_page, $allowed_per_page)) {
            $per_page = 10;
        }

        $offset = ($paged - 1) * $per_page;

        $where = "";
        if ($selected_user > 0) {
            $where = $wpdb->prepare(" WHERE c.user_id = %d ", $selected_user);
        }

        // 2. Obtener lista de usuarios para el filtro (solo los que tienen comandos)
        $users_with_commands = $wpdb->get_results("
            SELECT DISTINCT u.ID, u.user_login 
            FROM {$wpdb->users} u
            INNER JOIN $this->table_name c ON u.ID = c.user_id
            ORDER BY u.user_login ASC
        ");

        // 3. Obtener conteo total y resultados con filtros
        $total_items = $wpdb->get_var("SELECT COUNT(*) FROM $this->table_name c $where");
        $total_pages = ceil($total_items / $per_page);
        $table_exists = $wpdb->get_var($wpdb->prepare("SHOW TABLES LIKE %s", $this->table_name)) === $this->table_name;

        $results = $wpdb->get_results($wpdb->prepare("
            SELECT c.*, u.user_login, u.user_email 
            FROM $this->table_name c 
            LEFT JOIN {$wpdb->users} u ON c.user_id = u.ID 
            $where
            ORDER BY c.updated_at DESC
            LIMIT %d OFFSET %d
        ", $per_page, $offset), ARRAY_A);

        ?>
        <div class="wrap">
            <h1 class="wp-heading-inline">Comandos Sincronizados de Xpando</h1>
            <hr class="wp-header-end">

            <!-- Filtros -->
            <div class="tablenav top">
                <form method="get">
                    <input type="hidden" name="page" value="xpando-commands">
                    <div class="alignleft actions">
                        <!-- Filtro de Usuario -->
                        <select name="user_filter" id="user_filter">
                            <option value="0">Todos los usuarios</option>
                            <?php foreach ($users_with_commands as $u) : ?>
                                <option value="<?php echo (int)$u->ID; ?>" <?php selected($selected_user, $u->ID); ?>>
                                    <?php echo esc_html($u->user_login); ?>
                                </option>
                            <?php endforeach; ?>
                        </select>

                        <!-- Filtro de Cantidad -->
                        <select name="per_page" id="per_page">
                            <?php foreach ($allowed_per_page as $val) : ?>
                                <option value="<?php echo $val; ?>" <?php selected($per_page, $val); ?>>
                                    Mostrar <?php echo $val; ?> registros
                                </option>
                            <?php endforeach; ?>
                        </select>

                        <input type="submit" class="button" value="Aplicar">
                        
                        <?php if ($selected_user > 0 || $per_page != 10) : ?>
                            <a href="admin.php?page=xpando-commands" class="button secondary">Restablecer</a>
                        <?php endif; ?>
                    </div>
                </form>

                <div class="tablenav-pages">
                    <span class="displaying-num"><?php echo (int)$total_items; ?> registros</span>
                    <?php if ($total_pages > 1) : ?>
                        <span class="pagination-links">
                            <?php
                            echo paginate_links(array(
                                'base' => add_query_arg('paged', '%#%'),
                                'format' => '',
                                'prev_text' => '&laquo;',
                                'next_text' => '&raquo;',
                                'total' => $total_pages,
                                'current' => $paged,
                                'add_args' => array(
                                    'user_filter' => $selected_user,
                                    'per_page' => $per_page
                                )
                            ));
                            ?>
                        </span>
                    <?php endif; ?>
                </div>
            </div>

            <div style="background: #fff; padding: 15px; border-left: 4px solid #72aee6; margin: 10px 0 20px 0; box-shadow: 0 1px 1px rgba(0,0,0,.04);">
                <strong>📊 Estado:</strong>
                <span style="margin-left: 20px;">
                    Tabla: <code><?php echo $table_exists ? '✅ Activa' : '❌ No encontrada'; ?></code> | 
                    Total Global: <strong><?php echo (int)$wpdb->get_var("SELECT COUNT(*) FROM $this->table_name"); ?></strong>
                </span>
            </div>

            <table class="wp-list-table widefat fixed striped">
                <thead>
                    <tr>
                        <th scope="col" style="width: 15%;">Usuario</th>
                        <th scope="col" style="width: 15%;">Atajo (Shortcut)</th>
                        <th scope="col">Expansión</th>
                        <th scope="col" style="width: 15%;">Última Actualización</th>
                    </tr>
                </thead>
                <tbody>
                    <?php if ($results) : ?>
                        <?php foreach ($results as $row) : ?>
                            <tr>
                                <td>
                                    <?php if ($row['user_login']) : ?>
                                        <strong><?php echo esc_html($row['user_login']); ?></strong><br>
                                        <small><?php echo esc_html($row['user_email']); ?></small>
                                    <?php else : ?>
                                        <em style="color: #999;">ID de Usuario desconocido (<?php echo esc_html($row['user_id']); ?>)</em>
                                    <?php endif; ?>
                                </td>
                                <td><code><?php echo esc_html($row['shortcut']); ?></code></td>
                                <td class="expansion-cell">
                                    <div style="max-height: 100px; overflow-y: auto;">
                                        <?php 
                                        $expansion = $row['expansion'];
                                        if (strip_tags($expansion) === $expansion) {
                                            $expansion = str_replace('\\n', '<br>', esc_html($expansion));
                                            echo $expansion;
                                        } else {
                                            echo wp_kses_post($expansion);
                                        }
                                        ?>
                                    </div>
                                </td>
                                <td><?php echo esc_html($row['updated_at']); ?></td>
                            </tr>
                        <?php endforeach; ?>
                    <?php else : ?>
                        <tr>
                            <td colspan="4">No se han encontrado comandos con los filtros seleccionados.</td>
                        </tr>
                    <?php endif; ?>
                </tbody>
            </table>

            <!-- Paginación inferior -->
            <div class="tablenav bottom">
                <div class="tablenav-pages">
                    <?php if ($total_pages > 1) : ?>
                        <span class="pagination-links">
                            <?php
                            echo paginate_links(array(
                                'base' => add_query_arg('paged', '%#%'),
                                'format' => '',
                                'prev_text' => '&laquo;',
                                'next_text' => '&raquo;',
                                'total' => $total_pages,
                                'current' => $paged,
                                'add_args' => array(
                                    'user_filter' => $selected_user,
                                    'per_page' => $per_page
                                )
                            ));
                            ?>
                        </span>
                    <?php endif; ?>
                </div>
            </div>

            <style>
                .expansion-cell { white-space: pre-wrap; word-break: break-all; }
                code { background: #f0f0f1; padding: 3px 6px; border-radius: 4px; color: #d63638; font-weight: bold; }
                .tablenav .pagination-links a, .tablenav .pagination-links span {
                    padding: 5px 10px;
                    background: #fff;
                    border: 1px solid #ccc;
                    margin-left: -1px;
                    text-decoration: none;
                }
                .tablenav .pagination-links span.current { background: #f0f0f1; font-weight: bold; }
            </style>
        </div>
        <?php
    }

    /**
     * Crea la tabla en la base de datos si no existe
     */
    public function create_table() {
        global $wpdb;
        $charset_collate = $wpdb->get_charset_collate();

        $sql = "CREATE TABLE $this->table_name (
            id bigint(20) NOT NULL AUTO_INCREMENT,
            user_id bigint(20) NOT NULL,
            shortcut varchar(255) NOT NULL,
            expansion longtext NOT NULL,
            created_at datetime DEFAULT CURRENT_TIMESTAMP,
            updated_at datetime DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            PRIMARY KEY  (id),
            KEY user_id (user_id),
            KEY shortcut (shortcut)
        ) $charset_collate;";

        require_once(ABSPATH . 'wp-admin/includes/upgrade.php');
        dbDelta($sql);
    }

    /**
     * Registra los endpoints de la API REST
     */
    public function register_routes() {
        register_rest_route('xpando/v1', '/commands', array(
            array(
                'methods'             => 'GET',
                'callback'            => array($this, 'get_commands'),
                'permission_callback' => array($this, 'check_permission'),
            ),
            array(
                'methods'             => 'POST',
                'callback'            => array($this, 'save_commands'),
                'permission_callback' => array($this, 'check_permission'),
            ),
        ));

        // Endpoint de prueba para verificar conexión sin auth
        register_rest_route('xpando/v1', '/test', array(
            'methods'  => 'GET',
            'callback' => function() {
                $results = array(
                    'status' => 'online', 
                    'logged_in' => is_user_logged_in(),
                    'user_id' => get_current_user_id(),
                    'cookie_present' => !empty($_COOKIE)
                );
                return $results;
            },
            'permission_callback' => '__return_true'
        ));
    }

    /**
     * Verifica que el usuario esté autenticado en WordPress
     */
    public function check_permission() {
        if (is_user_logged_in()) {
            return true;
        }

        // Intento de rescate final: si no está logueado, intentar login manual aquí mismo
        $user_id = $this->auth_from_extension(0);
        if ($user_id > 0) {
            return true;
        }

        $this->log_sync_attempt(0, 'final_access_denied');
        return false;
    }

    /**
     * Obtiene todos los comandos del usuario actual
     */
    public function get_commands($request) {
        global $wpdb;
        $user_id = get_current_user_id();

        $results = $wpdb->get_results($wpdb->prepare(
            "SELECT shortcut, expansion FROM $this->table_name WHERE user_id = %d",
            $user_id
        ), ARRAY_A);

        $shortcuts = array();
        if ($results) {
            foreach ($results as $row) {
                $shortcuts[$row['shortcut']] = $row['expansion'];
            }
        }

        // Registrar que la lectura fue exitosa
        $this->log_sync_attempt($user_id, 'get_commands_ejecutado', count($shortcuts));

        return rest_ensure_response(array(
            'status' => 'success',
            'shortcuts' => $shortcuts
        ));
    }

    /**
     * Sincroniza los comandos recibidos con la base de datos
     */
    public function save_commands($request) {
        global $wpdb;
        $user_id = get_current_user_id();
        $params = $request->get_json_params();
        
        $shortcuts = isset($params['shortcuts']) ? $params['shortcuts'] : null;

        // Registrar intento de guardado
        $this->log_sync_attempt($user_id, 'save_commands_ejecutado', is_array($shortcuts) ? count($shortcuts) : 0);

        if ($shortcuts === null) {
            return new WP_Error('missing_data', 'No se recibieron comandos para sincronizar', array('status' => 400));
        }

        if (!is_array($shortcuts)) {
            $shortcuts = array(); // Si mandan algo vacío o no array, asumimos limpiar
        }

        // 1. Obtener los comandos actuales en DB para este usuario
        $db_shortcuts = $wpdb->get_results($wpdb->prepare(
            "SELECT shortcut FROM $this->table_name WHERE user_id = %d",
            $user_id
        ), ARRAY_A);
        $db_shortcuts_list = array_column($db_shortcuts, 'shortcut');

        // 2. Procesar inserciones y actualizaciones
        foreach ($shortcuts as $shortcut => $expansion) {
            $existing_id = $wpdb->get_var($wpdb->prepare(
                "SELECT id FROM $this->table_name WHERE user_id = %d AND shortcut = %s",
                $user_id,
                $shortcut
            ));

            if ($existing_id) {
                // Actualizar si ya existe
                $wpdb->update(
                    $this->table_name,
                    array('expansion' => $expansion, 'updated_at' => current_time('mysql')),
                    array('id' => $existing_id)
                );
            } else {
                // Insertar si es nuevo
                $wpdb->insert(
                    $this->table_name,
                    array(
                        'user_id'   => $user_id,
                        'shortcut'  => $shortcut,
                        'expansion' => $expansion,
                        'created_at' => current_time('mysql'),
                        'updated_at' => current_time('mysql')
                    )
                );
            }
        }

        // 3. Procesar eliminaciones
        $incoming_shortcuts_list = array_keys($shortcuts);
        foreach ($db_shortcuts_list as $db_shortcut) {
            if (!in_array($db_shortcut, $incoming_shortcuts_list)) {
                $wpdb->delete($this->table_name, array('user_id' => $user_id, 'shortcut' => $db_shortcut));
            }
        }

        // Registrar log de éxito
        $this->log_sync_attempt($user_id, 'success', count($shortcuts));

        return rest_ensure_response(array(
            'status' => 'success',
            'message' => 'Comandos sincronizados correctamente',
            'count' => count($shortcuts)
        ));
    }

    /**
     * Registra un intento de sincronización para depuración
     */
    private function log_sync_attempt($user_id, $status, $count = 0) {
        $logs = get_option('xpando_sync_debug_logs', array());
        $origin = isset($_SERVER['HTTP_ORIGIN']) ? $_SERVER['HTTP_ORIGIN'] : 'N/A';
        array_unshift($logs, array(
            'time'    => current_time('mysql'),
            'user_id' => $user_id,
            'status'  => $status,
            'count'   => $count,
            'ip'      => $_SERVER['REMOTE_ADDR'],
            'origin'  => $origin,
            'method'  => $_SERVER['REQUEST_METHOD']
        ));
        $logs = array_slice($logs, 0, 30);
        update_option('xpando_sync_debug_logs', $logs);
    }
}

// Inicializar el plugin
new Xpando_Sync_Manager();
